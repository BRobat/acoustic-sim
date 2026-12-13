import { Injectable, computed, signal } from '@angular/core';
import { formatMessage } from '../acoustics/format';
import { CORE_MESSAGES_EN, CoreMessageKey, CoreMessages } from '../acoustics/messages.en';
import { CORE_MESSAGES_PL } from '../acoustics/messages.pl';
import { UI_MESSAGES_EN, UiMessageKey, UiMessages } from './ui.en';
import { UI_MESSAGES_PL } from './ui.pl';

/**
 * Runtime translations: a small signal-based dictionary, no extra dependency.
 *
 * Why not Angular's build-time `$localize`: many texts are built in plain TypeScript from codes plus parameters
 * (warnings, verdicts) in the calculation core, which must stay free of Angular, and `$localize` would also mean one
 * build per language. A dictionary keeps the core's language files plain objects, switches language without a
 * reload, and makes missing translations visible in a unit test. If the app later needs ICU plurals or
 * translator tooling (XLIFF), the message files can be exported to that format.
 */
export type Lang = 'en' | 'pl';
export const LANGS: readonly Lang[] = ['en', 'pl'];

export type MessageKey = CoreMessageKey | UiMessageKey;
type Dictionary = Partial<Record<MessageKey, string>>;

export const DICTIONARIES: Record<Lang, Dictionary> = {
  en: { ...CORE_MESSAGES_EN, ...UI_MESSAGES_EN },
  pl: { ...(CORE_MESSAGES_PL as CoreMessages), ...(UI_MESSAGES_PL as UiMessages) },
};

const KEY = 'acoustic-sim.lang';

@Injectable({ providedIn: 'root' })
export class I18nService {
  readonly lang = signal<Lang>(load());

  /** The language's dictionary with English filling the gaps. */
  private readonly dict = computed<Dictionary>(() => ({
    ...DICTIONARIES.en,
    ...DICTIONARIES[this.lang()],
  }));

  /** The text for a key in the current language. Reading it in a template re-renders on language change. */
  readonly t = (key: MessageKey, params?: Readonly<Record<string, number | string>>): string =>
    formatMessage(this.dict()[key] ?? key, params, this.lang());

  setLang(lang: Lang): void {
    this.lang.set(lang);
    try {
      localStorage.setItem(KEY, lang);
    } catch {
      /* storage unavailable: the choice lasts for this visit */
    }
  }
}

function load(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    return LANGS.includes(v as Lang) ? (v as Lang) : 'en';
  } catch {
    return 'en';
  }
}
