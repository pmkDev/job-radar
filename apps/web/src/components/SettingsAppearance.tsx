import { useId } from "preact/hooks";
import { COLOR_SCHEME_CHOICES, type ColorSchemeSwitch } from "../color-scheme.js";
import type { Messages } from "../i18n/en.js";
import { LANGUAGE_NAMES, LANGUAGES, parseLanguageChoice, type LanguageSwitch } from "../i18n/language.js";
import { SegmentedControl } from "./SegmentedControl.js";
import { SettingRow } from "./SettingRow.js";

interface SettingsAppearanceProps {
  messages: Messages;
  colorScheme: ColorSchemeSwitch;
  /** Without it the language is not changeable here. */
  language?: LanguageSwitch | undefined;
}

/** The colour scheme and the language. */
export function SettingsAppearance({ messages, colorScheme, language }: SettingsAppearanceProps) {
  const text = messages.setup.dialog;
  const schemeId = useId();
  const languageId = useId();
  return (
    <>
      <SettingRow id={schemeId} title={text.colorScheme} hint={text.colorSchemeHint}>
        <SegmentedControl
          labelledBy={schemeId}
          options={COLOR_SCHEME_CHOICES.map((choice) => ({ value: choice, label: text.colorSchemes[choice] }))}
          value={colorScheme.choice}
          onChange={colorScheme.onChange}
        />
      </SettingRow>
      {language && (
        <SettingRow id={languageId} title={messages.setup.settings.language} hint={text.languageHint}>
          <select
            aria-labelledby={languageId}
            value={language.choice}
            onChange={(event) => {
              const choice = parseLanguageChoice(event.currentTarget.value);
              if (choice) language.onChange(choice);
            }}
          >
            <option value="auto">{messages.setup.settings.languageAuto}</option>
            {LANGUAGES.map((id) => (
              <option value={id} key={id} lang={id}>
                {LANGUAGE_NAMES[id]}
              </option>
            ))}
          </select>
        </SettingRow>
      )}
    </>
  );
}
