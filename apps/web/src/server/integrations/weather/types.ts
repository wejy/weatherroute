import "server-only";

import type { WeatherDto } from "@/lib/types";

export const FORECAST_DAYS = 16;
export const FORECAST_HOURS = 168;

export interface WeatherProvider {
  readonly name: "open-meteo" | "yr.no" | "mock";
  getForecast(input: {
    lat: number;
    lon: number;
    name?: string;
  }): Promise<WeatherDto>;
}
