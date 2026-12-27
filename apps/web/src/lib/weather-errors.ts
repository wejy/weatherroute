export class RoutingUnavailableError extends Error {
  readonly digest = "SERVICE_UNAVAILABLE";

  constructor() {
    super("Routing unavailable");
  }
}

export const WEATHER_UNAVAILABLE = "WEATHER_UNAVAILABLE";

export class WeatherUnavailableError extends Error {
  readonly digest = WEATHER_UNAVAILABLE;

  constructor() {
    super("Weather unavailable");
  }
}
