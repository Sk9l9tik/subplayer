(function(root) {
  'use strict';

  const defaults = Object.freeze({
    color: '#ffffff',
    size: 34,
    weight: 400,
    outlineColor: '#000000',
    outlineWidth: 0,
    shadowColor: '#000000',
    shadowWidth: 1,
    backgroundColor: '#000000',
    backgroundOpacity: 0.8,
    fontFamily: 'system-ui, sans-serif',
    blur: false,
    alignment: 'bottom',
    textAlignment: 'center',
    bottomOffset: 95,
    topOffset: 0,
    leftOffset: 0,
    rightOffset: 0,
    width: 94,
    lineHeight: 1,
    letterSpacing: 0,
    italic: false,
    secondaryLanguage: 'off',
    secondaryAppearance: Object.freeze({
      color: '#ffffff',
      size: 24,
      weight: 400,
      outlineColor: '#000000',
      outlineWidth: 0,
      shadowColor: '#000000',
      shadowWidth: 1,
      backgroundColor: '#000000',
      backgroundOpacity: 0.8,
      fontFamily: 'system-ui, sans-serif',
      blur: false,
      textAlignment: 'center',
      lineHeight: 1,
      letterSpacing: 0,
      italic: false
    })
  });

  const rules = {
    color: { type: 'color' },
    size: { min: 8, max: 96, step: 1 },
    weight: { min: 100, max: 900, step: 100 },
    outlineColor: { type: 'color' },
    outlineWidth: { min: 0, max: 5, step: 0.1 },
    shadowColor: { type: 'color' },
    shadowWidth: { min: 0, max: 10, step: 0.1 },
    backgroundColor: { type: 'color' },
    backgroundOpacity: { min: 0, max: 1, step: 0.01 },
    fontFamily: { type: 'font' },
    blur: { type: 'boolean' },
    alignment: { type: 'alignment' },
    textAlignment: { type: 'textAlignment' },
    bottomOffset: { min: 0, max: 500, step: 1 },
    topOffset: { min: 0, max: 500, step: 1 },
    leftOffset: { min: 0, max: 500, step: 1 },
    rightOffset: { min: 0, max: 500, step: 1 },
    width: { min: 10, max: 100, step: 1 },
    lineHeight: { min: 1, max: 3, step: 0.05 },
    letterSpacing: { min: -2, max: 10, step: 0.1 },
    italic: { type: 'boolean' },
    secondaryLanguage: { type: 'language' }
  };

  function valid(value, rule) {
    if (rule.type === 'color') return typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value);
    if (rule.type === 'font') return typeof value === 'string' && value.length > 0 && value.length <= 120 && /^[A-Za-z0-9 ,"'-]+$/.test(value);
    if (rule.type === 'boolean') return typeof value === 'boolean';
    if (rule.type === 'alignment') return value === 'top' || value === 'bottom';
    if (rule.type === 'textAlignment') return value === 'left' || value === 'center' || value === 'right';
    if (rule.type === 'language') return value === 'auto' || typeof value === 'string' && /^[a-z]{2,3}$/.test(value);
    if (typeof value !== 'number' || !Number.isFinite(value) || value < rule.min || value > rule.max) return false;
    const units = (value - rule.min) / rule.step;
    return Math.abs(units - Math.round(units)) < 1e-8;
  }

  function normalize(value) {
    const result = {};
    const source = value !== null && typeof value === 'object' ? value : null;
    Object.keys(defaults).forEach(function(key) {
      let candidate;
      if (source) {
        const descriptor = Object.getOwnPropertyDescriptor(source, key);
        if (descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value')) candidate = descriptor.value;
      }
      if (key === 'secondaryAppearance') {
        const secondary = candidate !== null && typeof candidate === 'object' ? candidate : null;
        result[key] = {};
        Object.keys(defaults.secondaryAppearance).forEach(function(styleKey) {
          const descriptor = secondary && Object.getOwnPropertyDescriptor(secondary, styleKey);
          const styleValue = descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value') ? descriptor.value : undefined;
          result[key][styleKey] = valid(styleValue, rules[styleKey]) ? styleValue : defaults.secondaryAppearance[styleKey];
        });
      } else result[key] = valid(candidate, rules[key]) ? candidate : defaults[key];
    });
    return result;
  }

  function rgba(color, opacity) {
    const red = parseInt(color.slice(1, 3), 16);
    const green = parseInt(color.slice(3, 5), 16);
    const blue = parseInt(color.slice(5, 7), 16);
    return 'rgba(' + red + ', ' + green + ', ' + blue + ', ' + opacity + ')';
  }

  let cachedTypographyKey = null;
  let cachedFontHeight = null;
  if (root.document && root.document.fonts) root.document.fonts.addEventListener('loadingdone', () => { cachedTypographyKey = null; });

  function measureFontHeight(value) {
    if (!root.document || !root.document.documentElement) return value.size * 1.2;
    const key = JSON.stringify([value.fontFamily, value.size, value.weight, value.italic, value.letterSpacing]);
    if (key === cachedTypographyKey) return cachedFontHeight;

    const host = root.document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;left:-10000px;top:0;visibility:hidden;contain:strict';
    const shadow = host.attachShadow({ mode: 'closed' });
    const span = root.document.createElement('span');
    span.style.cssText = 'all:initial;display:inline;font-family:' + value.fontFamily + ';font-size:' + value.size + 'px;font-weight:' + value.weight + ';font-style:' + (value.italic ? 'italic' : 'normal') + ';letter-spacing:' + value.letterSpacing + 'px;white-space:nowrap';
    span.textContent = 'Hg';
    shadow.appendChild(span);
    root.document.documentElement.appendChild(host);
    const height = span.getBoundingClientRect().height;
    host.remove();

    cachedTypographyKey = key;
    cachedFontHeight = height || value.size * 1.2;
    return cachedFontHeight;
  }

  function apply(element, settings) {
    const value = normalize(settings);
    const style = element.style;
    style.color = value.color;
    style.fontSize = value.size + 'px';
    style.fontWeight = String(value.weight);
    style.fontFamily = value.fontFamily;
    style.letterSpacing = value.letterSpacing + 'px';
    style.fontStyle = value.italic ? 'italic' : 'normal';
    const fontHeight = Math.ceil(measureFontHeight(value));
    const paintPadding = value.outlineWidth + (value.shadowWidth > 0 ? value.shadowWidth + 2 : 0);
    const linePadding = Math.ceil(Math.max(3, (value.size * value.lineHeight - fontHeight) / 2, paintPadding));
    style.lineHeight = (fontHeight + linePadding * 2) + 'px';
    style.setProperty('--subtitle-line-padding', linePadding + 'px');
    style.textAlign = value.textAlignment;
    style.webkitTextStroke = value.outlineWidth + 'px ' + value.outlineColor;
    style.paintOrder = 'stroke fill';
    style.textShadow = value.shadowWidth > 0 ? '0 2px ' + value.shadowWidth + 'px ' + value.shadowColor : 'none';
    style.setProperty('--subtitle-background', rgba(value.backgroundColor, value.backgroundOpacity));
    style.setProperty('--subtitle-blur', (value.blur ? 6 : 0) + 'px');
  }

  function applySecondary(element, settings) {
    const value = normalize({ secondaryAppearance: settings }).secondaryAppearance;
    const style = element.style;
    style.color = value.color;
    style.fontSize = value.size + 'px';
    style.fontWeight = String(value.weight);
    style.fontFamily = value.fontFamily;
    style.letterSpacing = value.letterSpacing + 'px';
    style.fontStyle = value.italic ? 'italic' : 'normal';
    const fontHeight = Math.ceil(measureFontHeight(value));
    const paintPadding = value.outlineWidth + (value.shadowWidth > 0 ? value.shadowWidth + 2 : 0);
    const linePadding = Math.ceil(Math.max(3, (value.size * value.lineHeight - fontHeight) / 2, paintPadding));
    style.lineHeight = (fontHeight + linePadding * 2) + 'px';
    style.setProperty('--subtitle-line-padding', linePadding + 'px');
    style.textAlign = value.textAlignment;
    style.webkitTextStroke = value.outlineWidth + 'px ' + value.outlineColor;
    style.paintOrder = 'stroke fill';
    style.textShadow = value.shadowWidth > 0 ? '0 2px ' + value.shadowWidth + 'px ' + value.shadowColor : 'none';
    style.setProperty('--subtitle-background', rgba(value.backgroundColor, value.backgroundOpacity));
    style.setProperty('--subtitle-blur', (value.blur ? 6 : 0) + 'px');
  }

  root.SubplayerAppearance = { defaults: defaults, normalize: normalize, apply: apply, applySecondary: applySecondary };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SubplayerAppearance;
})(typeof globalThis !== 'undefined' ? globalThis : this);
