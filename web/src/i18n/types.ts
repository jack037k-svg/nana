export type Locale = 'en' | 'ja' | 'zh-CN' | 'zh-TW' | 'ko';
export type LanguageSetting = 'system' | Locale;

export type MessageParams = Record<string, string | number>;

export type CountUnit = 'book' | 'bookPlus' | 'item' | 'volume' | 'page' | 'column' | 'second';
