#include "Audio.h"
#include "Dictionary.h"
#include "WordInfo.h"
#include "LLM.h"
#include "Anki.h"
#include "OpenRouter.h"
#include "Yandex.h"
#include <cctype>
#include <cstdlib>
#include <ctime>
#include <filesystem>
#include <iostream>
#include <iterator>
#include <memory>
#include <sstream>
#include <string>
#include <vector>

static std::string field(const std::string& j, const std::string& k) {
  return json_string_field(j, k);
}
static std::string quote(const std::string& s) { return "\"" + escape_json(s) + "\""; }
static std::string string_array(const std::vector<std::string>& values) {
  std::string result = "[";
  for (const auto& value : values) {
    if (result.size() > 1) result += ",";
    result += quote(value);
  }
  return result + "]";
}
static std::string component_array(const std::vector<Component>& components) {
  std::string result = "[";
  for (const auto& component : components) {
    if (result.size() > 1) result += ",";
    result += "{\"part\":" + quote(component.part) +
              ",\"meaning\":" + quote(component.meaning) + "}";
  }
  return result + "]";
}
static std::string sense_array(const std::vector<Sense>& senses) {
  std::vector<const Sense*> selected;
  for (const auto& sense : senses)
    if (!sense.translations.empty() && selected.size() < 3)
      selected.push_back(&sense);
  for (const auto& sense : senses)
    if (sense.translations.empty() && selected.size() < 3)
      selected.push_back(&sense);

  std::string result = "[";
  for (const auto* sense : selected) {
    if (result.size() > 1) result += ",";
    result += "{\"pos\":" + quote(sense->pos) +
              ",\"definition\":" + quote(sense->definition) +
              ",\"translations\":" + string_array(sense->translations) + "}";
  }
  return result + "]";
}
static std::string html(const std::string& s) { return anki_detail::escape_html(s); }
static bool token_char(unsigned char c) {
  return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
         (c >= '0' && c <= '9') || c == '\'' || c == '-';
}
static char ascii_lower(unsigned char c) {
  return c >= 'A' && c <= 'Z' ? static_cast<char>(c + ('a' - 'A')) : static_cast<char>(c);
}
static std::string preceding_word(const std::string& sentence, const std::string& word) {
  for (std::size_t i = 0; i + word.size() <= sentence.size(); ++i) {
    bool equal = true;
    for (std::size_t j = 0; j < word.size(); ++j)
      if (ascii_lower(sentence[i + j]) != ascii_lower(word[j])) { equal = false; break; }
    if (!equal || (i && token_char(sentence[i - 1])) ||
        (i + word.size() < sentence.size() && token_char(sentence[i + word.size()]))) continue;
    std::size_t end = i;
    while (end && !token_char(sentence[end - 1])) --end;
    std::size_t start = end;
    while (start && token_char(sentence[start - 1])) --start;
    return sentence.substr(start, end - start);
  }
  return {};
}
static std::string marked_sentence(const std::string& sentence, const std::string& word) {
  for (std::size_t i = 0; i + word.size() <= sentence.size(); ++i) {
    bool equal = true;
    for (std::size_t j = 0; j < word.size(); ++j)
      if (ascii_lower(sentence[i + j]) != ascii_lower(word[j])) { equal = false; break; }
    if (equal && (!i || !token_char(sentence[i - 1])) &&
        (i + word.size() == sentence.size() || !token_char(sentence[i + word.size()])))
      return sentence.substr(0, i) + "**" + sentence.substr(i, word.size()) + "**" + sentence.substr(i + word.size());
  }
  return sentence;
}

int main(int argc, char** argv) {
  try {
    if (argc < 2 || !argv[1] || !*argv[1])
      throw std::runtime_error("data directory argument required");
    const std::string data = argv[1];
    std::string request((std::istreambuf_iterator<char>(std::cin)), {});
    if (request.size() > 900 * 1024) throw std::runtime_error("request too large");

    const std::string action = field(request, "action");
    if (action == "status") {
      const bool data_exists = std::filesystem::is_directory(data);
      const bool dictionaries_available = std::filesystem::exists(data + "/wiktionary.tsv") &&
                                          std::filesystem::exists(data + "/simple.tsv") &&
                                          std::filesystem::exists(data + "/eng-rus/eng-rus.dict") &&
                                          (std::filesystem::exists(data + "/eng-rus/eng-rus.idx") ||
                                           std::filesystem::exists(data + "/eng-rus/eng-rus.idx.gz"));
      std::cout << "{\"ok\":true,\"result\":{\"lookup\":true,\"export\":true,\"dataPath\":" << quote(data)
                << ",\"dataPathExists\":" << (data_exists ? "true" : "false")
                << ",\"dictionariesAvailable\":" << (dictionaries_available ? "true" : "false")
                << ",\"exportAudioFields\":[\"ExpressionAudio\",\"SentenceAudio\"]}}";
      return 0;
    }
    if (action != "lookup" && action != "export")
      throw std::runtime_error("unknown action");

    const std::string word = field(request, "word");
    const std::string sentence = field(request, "sentence");
    if (word.empty() || word.size() > 256 || sentence.size() > 8192)
      throw std::runtime_error("invalid word or sentence size");

    Dictionary dict;
    const bool dictionary_loaded = dict.load(data + "/eng-rus/eng-rus");
    Lexicon lex;
    const bool lexicon_loaded = lex.load(data);
    const auto entry = dict.lookup(word);
    WordInfo info = lex.lookup(word, preceding_word(sentence, word), entry ? entry->headword : "");

    if (action == "lookup") {
      std::string definition = info.definition;
      if (definition.empty() && !info.glosses.empty()) definition = info.glosses.front();
      std::string translation;
      if (entry && !entry->senses.empty() && !entry->senses.front().translations.empty())
        translation = entry->senses.front().translations.front();

      std::string sentence_translation, aligned, sentence_translation_html, translation_html, warning;
      if (!dictionary_loaded || !lexicon_loaded) warning = "Dictionary data unavailable";
      if (!sentence.empty()) {
        const bool local_only = std::getenv("ENGHELPER_LOCAL_ONLY") &&
                                std::string(std::getenv("ENGHELPER_LOCAL_ONLY")) == "1";
        OpenRouterClient remote;
        const bool use_remote = !local_only && remote.configured();
        if (!local_only) {
          std::string selected_html = html(marked_sentence(sentence, word));
          const std::string marked = "**";
          const auto first = selected_html.find(marked);
          if (first != std::string::npos) {
            const auto second = selected_html.find(marked, first + marked.size());
            if (second != std::string::npos) {
              selected_html.replace(second, marked.size(), "</b>");
              selected_html.replace(first, marked.size(), "<b>");
            }
          }
          try {
            YandexTranslator y;
            sentence_translation_html = y.translate_html(selected_html);
            const auto bold = sentence_translation_html.find("<b>");
            if (bold != std::string::npos) {
              const auto end_bold = sentence_translation_html.find("</b>", bold + 3);
              if (end_bold != std::string::npos) {
                translation_html = sentence_translation_html.substr(bold + 3, end_bold - bold - 3);
              }
            }
          } catch (const std::exception&) {}
        }
        auto explain = [&]() {
          if (!definition.empty()) return;
          std::string answer = use_remote ? remote.explain(word, info.pos, sentence) :
              ([&]() { OllamaClient local; return local.explain(word, info.pos, sentence); })();
          Lexicon::apply_model_answer(info, answer);
          definition = info.definition;
        };
        auto translate = [&]() {
          if (use_remote) sentence_translation = remote.translate(marked_sentence(sentence, word), {});
          else {
            OllamaClient local;
            local.translate(marked_sentence(sentence, word), [&](const std::string& piece) { sentence_translation += piece; });
          }
        };
        try { explain(); } catch (const std::exception& e) { if (!warning.empty()) warning += "; "; warning += e.what(); }
        if (sentence_translation_html.empty())
          try { translate(); } catch (const std::exception& e) { if (!warning.empty()) warning += "; "; warning += e.what(); }
        if (!sentence_translation.empty()) {
          try {
            aligned = use_remote ? remote.aligned(sentence, sentence_translation, word) :
                ([&]() { OllamaClient local; return local.aligned(sentence, sentence_translation, word); })();
            if (!aligned.empty()) translation = aligned;
          } catch (const std::exception& e) { if (!warning.empty()) warning += "; "; warning += e.what(); }
        }
      }
      std::cout << "{\"ok\":true,\"result\":{\"word\":" << quote(word)
                << ",\"definition\":" << quote(definition)
                << ",\"translation\":" << quote(translation)
                << ",\"sentenceTranslation\":" << quote(sentence_translation)
                << ",\"sentenceTranslationHtml\":" << quote(sentence_translation_html)
                << ",\"translationHtml\":" << quote(translation_html)
                << ",\"alignedSentence\":" << quote(aligned)
                << ",\"warning\":" << quote(warning)
                << ",\"ipa\":" << quote(entry ? entry->ipa : "")
                << ",\"level\":" << quote(info.level)
                << ",\"pos\":" << quote(info.pos)
                << ",\"example\":" << quote(info.example)
                << ",\"inflection\":" << quote(info.inflection)
                << ",\"synonyms\":" << string_array(info.synonyms)
                << ",\"forms\":" << string_array(info.forms)
                << ",\"labels\":" << string_array(info.labels)
                << ",\"glosses\":" << string_array(info.glosses)
                << ",\"components\":" << component_array(info.components)
                << ",\"senses\":"
                << sense_array(entry ? entry->senses : std::vector<Sense>{})
                << "}}";
      return 0;
    }

    const std::string definition = field(request, "definition");
    const std::string translation = field(request, "translation");
    const std::string sentence_translation = field(request, "sentenceTranslation");
    AnkiNote note = make_anki_note(word, entry, info, sentence, translation, sentence_translation);
    note.word = word;
    std::string audio_word = entry ? entry->headword : word;
    for (char& c : audio_word) c = ascii_lower(c);
    Pronunciations pronunciations(data + "/audio");
    note.audio_path = pronunciations.fetch(audio_word);
    if (note.audio_path.empty() || !std::filesystem::is_regular_file(note.audio_path) ||
        std::filesystem::file_size(note.audio_path) == 0)
      throw std::runtime_error("Dictionary pronunciation unavailable for " + audio_word +
                               "; check EngHelper audio data and network access");
    note.definitions = "<div>" + html(definition) + "</div>";
    note.picture_base64 = field(request, "picture");
    if (note.picture_base64.size() > 2 * 1024 * 1024)
      throw std::runtime_error("picture too large");

    note.video_audio_base64 = field(request, "videoAudio");

    const std::string source = field(request, "source");
    const std::string url = field(request, "url");
    if (!source.empty()) note.in_context += "<div>" + html(source) + "</div>";
    if (!url.empty()) note.in_context += "<div>" + html(url) + "</div>";

    const std::string tags = field(request, "tagsText");
    std::istringstream tag_stream(tags);
    std::string tag;
    while (std::getline(tag_stream, tag))
      if (!tag.empty()) note.tags.push_back(tag);
    AnkiClient client;
    client.add(note);
    std::cout << "{\"ok\":true,\"result\":{\"word\":" << quote(word)
              << ",\"exported\":true}}";
    return 0;
  } catch (const std::exception& e) {
    std::cout << "{\"ok\":false,\"error\":" << quote(e.what()) << "}";
    return 0;
  }
}
