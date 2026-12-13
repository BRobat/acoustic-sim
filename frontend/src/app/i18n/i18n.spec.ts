import { TestBed } from '@angular/core/testing';
import { formatMessage, placeholders } from '../acoustics/format';
import { CORE_MESSAGES_EN } from '../acoustics/messages.en';
import { ROOM_TYPE_IDS } from '../acoustics/targets';
import { DICTIONARIES, I18nService, LANGS, MessageKey } from './i18n.service';
import { UI_MESSAGES_EN } from './ui.en';

describe('formatMessage', () => {
  it('fills placeholders, formats numbers for the language and keeps unknown ones visible', () => {
    expect(formatMessage('{a} m and {b}', { a: 0.5, b: 'x' })).toBe('0.5 m and x');
    expect(formatMessage('{a} s', { a: 0.5 }, 'pl')).toBe('0,5 s');
    expect(formatMessage('{a}', { a: 1234.56789 })).toBe('1234.568');
    expect(formatMessage('{missing}', {})).toBe('{missing}');
  });
});

describe('message files', () => {
  it('core and UI keys do not collide', () => {
    const ui = new Set(Object.keys(UI_MESSAGES_EN));
    expect(Object.keys(CORE_MESSAGES_EN).filter((k) => ui.has(k))).toEqual([]);
  });

  it('has a name for every room type', () => {
    for (const id of ROOM_TYPE_IDS) {
      expect(CORE_MESSAGES_EN[`roomType.${id}`]).toBeTruthy();
      expect(CORE_MESSAGES_EN[`roomType.${id}.inSentence`]).toBeTruthy();
    }
  });

  for (const lang of LANGS.filter((l) => l !== 'en')) {
    it(`${lang}: only known keys, and no placeholders English does not have`, () => {
      const en = DICTIONARIES.en;
      for (const [key, text] of Object.entries(DICTIONARIES[lang])) {
        const english = en[key as MessageKey];
        expect(english, `unknown key ${key}`).toBeDefined();
        const allowed = new Set(placeholders(english!));
        for (const p of placeholders(text!)) expect(allowed.has(p), `${key}: {${p}}`).toBe(true);
      }
    });
  }
});

describe('I18nService', () => {
  beforeEach(() => localStorage.clear());

  it('translates with English as the fallback and switches language at runtime', () => {
    const i18n = TestBed.inject(I18nService);
    expect(i18n.t('roomType.bedroom')).toBe('Bedroom');
    expect(i18n.t('card.seconds', { t: 0.5 })).toBe('0.5 s');
    i18n.setLang('pl');
    expect(i18n.lang()).toBe('pl');
    // The Polish file is not filled yet: English text, Polish number format.
    expect(i18n.t('card.seconds', { t: 0.5 })).toBe('0,5 s');
    expect(localStorage.getItem('acoustic-sim.lang')).toBe('pl');
  });
});
