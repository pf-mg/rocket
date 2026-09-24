import { describe, expect, test } from "bun:test";

import { setLocale } from "../src/i18n";
import {
  MODEL_PICKER_DEFAULT_SUBTITLE,
  MODEL_PICKER_UNAVAILABLE_SUBTITLE,
  resolveModelPickerSubtitle,
} from "../src/react-app/domains/session/modals/model-picker-modal";

describe("model picker subtitle", () => {
  test("keeps the normal session subtitle by default", () => {
    setLocale("en");
    expect(MODEL_PICKER_DEFAULT_SUBTITLE).toBe("models.picker_default_subtitle");
    expect(resolveModelPickerSubtitle(undefined)).toBe("Select a model for this session.");
  });

  test("supports the unavailable-model recovery subtitle", () => {
    setLocale("en");
    expect(MODEL_PICKER_UNAVAILABLE_SUBTITLE).toBe("models.picker_unavailable_subtitle");
    expect(resolveModelPickerSubtitle(MODEL_PICKER_UNAVAILABLE_SUBTITLE)).toBe(
      "The model you were using is no longer available, please select a different model for this session.",
    );
  });

  test("resolves subtitles in pt-BR", () => {
    setLocale("pt-BR");
    expect(resolveModelPickerSubtitle(undefined)).toBe("Selecione um modelo para esta sessão.");
    setLocale("en");
  });
});
