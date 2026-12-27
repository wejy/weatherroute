import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import AppError from "@/app/error";
import { WeatherUnavailableError } from "@/lib/weather-errors";
import { createTranslator, getDictionary } from "@solviax/i18n";

jest.mock("next/link", () => "a");
jest.mock("@/components/i18n/locale-provider", () => ({
  useI18n: () => ({ t: createTranslator(getDictionary("fi")) }),
}));

test("the weather digest selects forecast recovery without exposing server details", () => {
  const error = Object.assign(new Error("internal details"), {
    digest: new WeatherUnavailableError().digest,
  });
  const html = renderToStaticMarkup(createElement(AppError, { error, reset: jest.fn() }));
  expect(html).toContain(getDictionary("fi").errors.forecastUnavailable);
  expect(html).toContain(getDictionary("fi").errors.retry);
  expect(html).not.toContain(error.message);
});
