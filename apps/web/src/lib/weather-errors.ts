export const WEATHER_UNAVAILABLE = "WEATHER_UNAVAILABLE";

export class WeatherUnavailableError extends Error {
  readonly digest = WEATHER_UNAVAILABLE;

  constructor() {
    super("Weather unavailable");
  }
}
