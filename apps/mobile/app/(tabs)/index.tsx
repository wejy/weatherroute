import { formatRecommendation } from "@solviax/i18n";
import { useCallback, useEffect, useRef, useState, useMemo } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import FontAwesome from "@expo/vector-icons/FontAwesome";
import { Link, type Href } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useI18n } from "@/lib/i18n";
import { apiGet, getApiBaseUrl, ApiError, type PublicQuota } from "@/lib/api";
import { saveLastDiscover, loadLastDiscoverCached } from "@/lib/discover-cache";
import {
  detectCoarsePlace,
  detectCurrentPlace,
  LocationDetectError,
} from "@/lib/location";
import {
  CUSTOM_RADIUS_DEFAULT_KM,
  CUSTOM_RADIUS_MAX_KM,
  CUSTOM_RADIUS_MIN_KM,
  DEFAULT_DISTANCE_KEY,
  DISTANCE_PRESET_KEYS,
  FREE_MAX_DISTANCE_KEY,
  formatDistanceKm,
  isProDistance,
  resolveRadiusKm,
} from "@/lib/distance";
import { fetchSession, type DiscoverTier } from "@/lib/session";
import {
  clampDateKey,
  isDateKey,
  maxForecastDateKey,
  minForecastDateKey,
  resolveDateWindow,
  type DatePreset,
  type DateWindow,
} from "@/lib/dates";
import type { AppColors } from "@/constants/Colors";
import { useColors } from "@/lib/theme";
import { DestinationCard } from "@/components/DestinationCard";
import { SoftPaywall, QuotaHint } from "@/components/SoftPaywall";
import { PlaceAutocomplete } from "@/components/PlaceAutocomplete";
import type { DiscoverResultDto, PlaceDto, WeatherGoal } from "@/lib/types";
import { createModuleLogger } from "@/lib/logger";

const log = createModuleLogger("discover");

const GOALS: WeatherGoal[] = ["best", "sun", "dry", "mild", "rain", "warm"];
const DATE_PRESETS: DatePreset[] = ["today", "tomorrow", "weekend", "custom"];
type DistanceOption = (typeof DISTANCE_PRESET_KEYS)[number] | "custom";

export default function DiscoverScreen() {
  const { t, translateCondition, locale } = useI18n();

  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const autoStarted = useRef(false);
  const minDate = minForecastDateKey();
  const maxDate = maxForecastDateKey();

  const [originQuery, setOriginQuery] = useState("");
  const [selectedPlace, setSelectedPlace] = useState<PlaceDto | null>(null);
  const [locating, setLocating] = useState(false);
  const [locatingMode, setLocatingMode] = useState<"coarse" | "precise" | null>(
    null,
  );
  const [coarseHint, setCoarseHint] = useState(false);
  const [goal, setGoal] = useState<WeatherGoal>("best");
  const [dateWindow, setDateWindow] = useState<DateWindow>(() =>
    resolveDateWindow({ preset: "weekend", locale }),
  );
  const [distance, setDistance] = useState<DistanceOption>(DEFAULT_DISTANCE_KEY);
  const [customRadiusKm, setCustomRadiusKm] = useState(CUSTOM_RADIUS_DEFAULT_KM);
  const [result, setResult] = useState<DiscoverResultDto | null>(null);
  const [showingCached, setShowingCached] = useState(false);
  const latestSearch = useRef(0);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paywalled, setPaywalled] = useState(false);
  const [quota, setQuota] = useState<PublicQuota | null>(null);
  const [tier, setTier] = useState<DiscoverTier>("anon");
  const [filtersDirty, setFiltersDirty] = useState(false);
  const [showPendingBanner, setShowPendingBanner] = useState(false);
  const apiReady = Boolean(getApiBaseUrl());
  const isPro = tier === "pro";

  useEffect(() => {
    void fetchSession().then((s) => setTier(s.tier));
  }, []);

  // Delay sticky “update results” notice; reset while the user is still editing.
  useEffect(() => {
    const ready = filtersDirty && Boolean(selectedPlace || originQuery.trim());
    if (!ready) {
      setShowPendingBanner(false);
      return;
    }
    setShowPendingBanner(false);
    const id = setTimeout(() => setShowPendingBanner(true), 7000);
    return () => clearTimeout(id);
  }, [
    filtersDirty,
    selectedPlace,
    originQuery,
    distance,
    customRadiusKm,
    dateWindow.preset,
    dateWindow.startDate,
    dateWindow.endDate,
  ]);

  useEffect(() => {
    setDateWindow((prev) =>
      resolveDateWindow({
        preset: prev.preset,
        startDate: prev.startDate,
        endDate: prev.endDate,
        locale,
      }),
    );
  }, [locale]);

  const runDiscover = useCallback(
    async (
      place: PlaceDto,
      weatherGoal: WeatherGoal,
      opts?: {
        dateWindow?: DateWindow;
        distance?: DistanceOption;
        radiusKm?: number;
      },
    ) => {
      const requestId = ++latestSearch.current;
      const nextDistance = opts?.distance ?? distance;
      const nextWindow = opts?.dateWindow ?? dateWindow;
      const nextRadius = opts?.radiusKm ?? customRadiusKm;
      setLoading(true);
      setError(null);
      setPaywalled(false);
      try {
        log.info(
          {
            origin: place.name,
            weatherGoal,
            distance: nextDistance,
          },
          "discover start",
        );
        const data = await apiGet<DiscoverResultDto>("/api/discover", {
          origin: place.placeName,
          lat: place.lat,
          lon: place.lon,
          weatherGoal,
          distance: nextDistance,
          radiusKm:
            nextDistance === "custom"
              ? resolveRadiusKm("custom", nextRadius)
              : undefined,
          datePreset: nextWindow.preset,
          startDate: nextWindow.startDate,
          endDate: nextWindow.endDate,
          lang: locale,
        });
        if (requestId !== latestSearch.current) return;
        setResult(data);
        setQuota(null);
        setShowingCached(false);
        setFiltersDirty(false);
        void saveLastDiscover(data, place.id?.startsWith("coarse-"));
        log.info(
          {
            origin: place.name,
            destinations: data.destinations.length,
          },
          "discover ok",
        );
      } catch (e) {
        if (requestId !== latestSearch.current) return;
        if (e instanceof ApiError && e.isPaywall) {
          log.warn(
            { origin: place.name, remaining: e.quota?.remaining },
            "discover paywalled",
          );
          setPaywalled(true);
          setQuota(e.quota);
          setResult(null);
          setShowingCached(false);
          setError(null);
        } else {
          log.warn({ err: e, origin: place.name }, "discover failed");
          const isOffline = e instanceof Error && e.message === "NETWORK";
          const unavailable = e instanceof ApiError && e.isServiceUnavailable;
          const serviceMessage = e instanceof ApiError && e.isForecastUnavailable
            ? t("errors.forecastUnavailable")
            : t("mobile.serviceUnavailable");
          const cached = isOffline || unavailable ? await loadLastDiscoverCached() : null;
          if (requestId !== latestSearch.current) return;
          if (cached?.result?.destinations?.length) {
            setResult(cached.result);
            setShowingCached(true);
            setError(isOffline
              ? t("mobile.offlineCachedBanner")
              : `${serviceMessage} ${t("mobile.cachedResults")}`);
          } else {
            setResult(null);
            setShowingCached(false);
            const message =
              e instanceof Error && e.message === "MISSING_API_URL"
                ? t("mobile.apiMissing")
                : isOffline
                  ? t("mobile.offlineNoCache")
                  : unavailable ? serviceMessage : t("mobile.errorGeneric");
            setError(message);
          }
        }
      } finally {
        if (requestId === latestSearch.current) setLoading(false);
      }
    },
    [customRadiusKm, dateWindow, distance, locale, t],
  );

  const applyPlace = useCallback(
    async (
      place: PlaceDto,
      opts?: {
        distance?: DistanceOption;
        andSearch?: boolean;
      },
    ) => {
      setSelectedPlace(place);
      setOriginQuery(place.placeName);
      let nextDistance = opts?.distance;
      if (nextDistance && !isPro && isProDistance(nextDistance)) {
        nextDistance = FREE_MAX_DISTANCE_KEY;
      }
      if (nextDistance) setDistance(nextDistance);
      if (opts?.andSearch !== false) {
        await runDiscover(place, goal, {
          distance: nextDistance,
        });
      }
    },
    [goal, isPro, runDiscover],
  );

  const locateCoarse = useCallback(async (restore = false) => {
    if (!apiReady) {
      setError(t("mobile.apiMissing"));
      return;
    }
    setLocating(true);
    setLocatingMode("coarse");
    setError(null);
    try {
      if (restore) {
        const cached = await loadLastDiscoverCached().catch(() => null);
        const origin = cached?.result?.origin;
        if (cached?.result?.destinations?.length) setResult(cached.result);
        if (origin && !cached.automaticOrigin && origin.id !== "pending" &&
            typeof origin.placeName === "string" && origin.placeName.trim() &&
            Number.isFinite(origin.lat) && Math.abs(origin.lat) <= 90 &&
            Number.isFinite(origin.lon) && Math.abs(origin.lon) <= 180) {
          await applyPlace(origin);
          return;
        }
      }
      const coarse = await detectCoarsePlace();
      setCoarseHint(true);
      await applyPlace(coarse.place, {
        distance: coarse.suggestedDistance,
        andSearch: true,
      });
    } catch {
      setError(t("location.failed"));
      setCoarseHint(false);
    } finally {
      setLocating(false);
      setLocatingMode(null);
    }
  }, [apiReady, applyPlace, t]);

  const locatePrecise = useCallback(async () => {
    if (!apiReady) {
      setError(t("mobile.apiMissing"));
      return;
    }
    setLocating(true);
    setLocatingMode("precise");
    setError(null);
    try {
      const place = await detectCurrentPlace(t("mobile.here"), locale);
      setCoarseHint(false);
      await applyPlace(place, { andSearch: true });
    } catch (e) {
      if (e instanceof LocationDetectError) {
        if (e.code === "denied") setError(t("location.denied"));
        else setError(t("location.failed"));
      } else {
        setError(t("location.failed"));
      }
    } finally {
      setLocating(false);
      setLocatingMode(null);
    }
  }, [apiReady, applyPlace, locale, t]);

  useEffect(() => {
    if (!apiReady || autoStarted.current) return;
    autoStarted.current = true;
    void locateCoarse(true);
  }, [apiReady, locateCoarse]);

  function selectPlace(place: PlaceDto) {
    setSearchError(null);
    setCoarseHint(false);
    setSelectedPlace(place);
    setOriginQuery(place.placeName);
    setFiltersDirty(true);
  }

  function onSearch() {
    setSearchError(null);
    if (selectedPlace) {
      void runDiscover(selectedPlace, goal);
      return;
    }
    if (originQuery.trim().length >= 2) {
      void (async () => {
        try {
          const data = await apiGet<{ results?: PlaceDto[] }>("/api/search", {
            q: originQuery.trim(),
            limit: 1,
            mode: "precise",
            lang: locale === "fi" ? "fi" : "en",
          });
          const first = data.results?.[0];
          if (!first) {
            setSearchError(t("search.placeNotFound"));
            return;
          }
          setSelectedPlace(first);
          setOriginQuery(first.placeName);
          void runDiscover(first, goal);
        } catch (err) {
          setSearchError(t(err instanceof ApiError && err.status === 429
            ? "search.rateLimited" : "search.placeNotFound"));
        }
      })();
      return;
    }
    setError(t("search.chooseOrigin"));
  }

  const distanceOptions: DistanceOption[] = [
    ...DISTANCE_PRESET_KEYS,
    "custom",
  ];

  const pick = result?.recommendation &&
    formatRecommendation(t, locale, result.recommendation, result.origin.name);
  const rankingHint = result ? t(`ranking.${result.weatherGoal}`) : "";
  const rankingDetails = pick
    ? [pick.title, pick.facts, pick.comparison, pick.detail, rankingHint].filter(Boolean).join(" ")
    : rankingHint;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[
        styles.content,
        { paddingTop: Math.max(insets.top, 12) + 8 },
      ]}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={loading}
          onRefresh={() => {
            if (locating) return;
            if (selectedPlace) void runDiscover(selectedPlace, goal);
            else if (!originQuery.trim()) void locateCoarse();
          }}
          tintColor={colors.primary}
        />
      }
    >
      <Text style={styles.brand}>{t("brand")}</Text>
      <Text style={styles.headline}>
        {t("home.headline")}
        {"\n"}
        {t("home.headlineBreak")}
      </Text>
      <Text style={styles.subhead}>{t("home.subhead")}</Text>
      <Text style={styles.tagline}>
        {t("home.tagline")}{" "}
        <Link href={"/(tabs)/about" as Href}>
          <Text style={styles.taglineLink}>{t("home.taglineLink")}</Text>
        </Link>
      </Text>

      {!apiReady && (
        <View style={styles.banner} accessibilityRole="alert">
          <Text style={styles.bannerText}>{t("mobile.apiMissing")}</Text>
          <Text style={styles.bannerHint}>{t("mobile.openWebHint")}</Text>
        </View>
      )}

      <View style={styles.panel}>
        <Text style={styles.label}>{t("search.whereFrom")}</Text>
        <PlaceAutocomplete
          value={originQuery}
          onSearchError={setSearchError}
          onChange={(v) => {
            setSearchError(null);
            setOriginQuery(v);
            setCoarseHint(false);
            setFiltersDirty(true);
          }}
          onPlaceSelect={(place) => {
            if (!place) {
              setSelectedPlace(null);
              setFiltersDirty(true);
              return;
            }
            selectPlace(place);
          }}
          placeholder={
            locatingMode === "precise"
              ? t("location.detecting")
              : locatingMode === "coarse"
                ? t("location.detectingCoarse")
                : t("location.placeholder")
          }
          proximity={
            selectedPlace
              ? { lat: selectedPlace.lat, lon: selectedPlace.lon }
              : result
                ? { lat: result.origin.lat, lon: result.origin.lon }
                : null
          }
          selected={Boolean(selectedPlace)}
          editable={!locating && apiReady}
          trailing={
            <Pressable
              onPress={() => void locatePrecise()}
              disabled={locating || !apiReady}
              accessibilityLabel={t("location.useMyLocation")}
              style={[styles.geoBtn, locating && styles.disabled]}
            >
              {locating ? (
                <ActivityIndicator color={colors.primary} />
              ) : (
                <FontAwesome
                  name="location-arrow"
                  size={18}
                  color={colors.primary}
                />
              )}
            </Pressable>
          }
        />
        {searchError && (
          <Text style={styles.error} accessibilityRole="alert">{searchError}</Text>
        )}

        <Text style={styles.label}>{t("search.whenGoing")}</Text>
        <Text style={styles.dateRangeHint}>{dateWindow.rangeLabel}</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
        >
          {DATE_PRESETS.map((preset) => {
            const active = dateWindow.preset === preset;
            return (
              <Pressable
                key={preset}
                onPress={() => {
                  const next = resolveDateWindow({
                    preset,
                    startDate: dateWindow.startDate,
                    endDate: dateWindow.endDate,
                    locale,
                  });
                  setDateWindow(next);
                  if (preset !== "custom") {
                    setFiltersDirty(true);
                  }
                }}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {t(`dates.${preset}`)}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {dateWindow.preset === "custom" && (
          <View style={styles.customDates}>
            <View style={styles.customDateField}>
              <Text style={styles.customDateLabel}>{t("dates.start")}</Text>
              <TextInput
                value={dateWindow.startDate}
                onChangeText={(v) => {
                  const raw = v.trim();
                  if (!isDateKey(raw)) {
                    setDateWindow((prev) => ({ ...prev, startDate: raw }));
                    return;
                  }
                  const startDate = clampDateKey(raw, minDate, maxDate);
                  const endDate =
                    dateWindow.endDate < startDate
                      ? startDate
                      : isDateKey(dateWindow.endDate)
                        ? dateWindow.endDate
                        : startDate;
                  setDateWindow(
                    resolveDateWindow({
                      preset: "custom",
                      startDate,
                      endDate,
                      locale,
                    }),
                  );
                }}
                onEndEditing={() => {
                  const next = resolveDateWindow({
                    preset: "custom",
                    startDate: clampDateKey(
                      dateWindow.startDate,
                      minDate,
                      maxDate,
                    ),
                    endDate: clampDateKey(
                      dateWindow.endDate,
                      minDate,
                      maxDate,
                    ),
                    locale,
                  });
                  setDateWindow(next);
                  setFiltersDirty(true);
                }}
                placeholder={t("mobile.isoDatePlaceholder")}
                placeholderTextColor={colors.outline}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.dateInput}
                accessibilityLabel={t("dates.start")}
              />
            </View>
            <View style={styles.customDateField}>
              <Text style={styles.customDateLabel}>{t("dates.end")}</Text>
              <TextInput
                value={dateWindow.endDate}
                onChangeText={(v) => {
                  const raw = v.trim();
                  if (!isDateKey(raw)) {
                    setDateWindow((prev) => ({ ...prev, endDate: raw }));
                    return;
                  }
                  const endDate = clampDateKey(
                    raw,
                    isDateKey(dateWindow.startDate)
                      ? dateWindow.startDate
                      : minDate,
                    maxDate,
                  );
                  setDateWindow(
                    resolveDateWindow({
                      preset: "custom",
                      startDate: isDateKey(dateWindow.startDate)
                        ? dateWindow.startDate
                        : endDate,
                      endDate,
                      locale,
                    }),
                  );
                }}
                onEndEditing={() => {
                  const next = resolveDateWindow({
                    preset: "custom",
                    startDate: clampDateKey(
                      dateWindow.startDate,
                      minDate,
                      maxDate,
                    ),
                    endDate: clampDateKey(
                      dateWindow.endDate,
                      minDate,
                      maxDate,
                    ),
                    locale,
                  });
                  setDateWindow(next);
                  setFiltersDirty(true);
                }}
                placeholder={t("mobile.isoDatePlaceholder")}
                placeholderTextColor={colors.outline}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.dateInput}
                accessibilityLabel={t("dates.end")}
              />
            </View>
          </View>
        )}

        <Text style={styles.label}>{t("search.howFar")}</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
        >
          {distanceOptions.map((key) => {
            const active = distance === key;
            const locked = !isPro && isProDistance(key);
            return (
              <Pressable
                key={key}
                disabled={locked}
                onPress={() => {
                  if (locked) return;
                  setDistance(key);
                  setFiltersDirty(true);
                }}
                style={[
                  styles.chip,
                  active && styles.chipActive,
                  locked && styles.chipLocked,
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    active && styles.chipTextActive,
                    locked && styles.chipTextLocked,
                  ]}
                >
                  {locked
                    ? t("search.distanceProOption", {
                        label: t(`search.distances.${key}`),
                      })
                    : t(`search.distances.${key}`)}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
        {!isPro ? (
          <Text style={styles.hint}>{t("search.distanceProHint")}</Text>
        ) : null}

        {distance === "custom" && isPro && (
          <View style={styles.customRadius}>
            <Text style={styles.customRadiusLabel}>
              {t("search.customRadius")} ·{" "}
              {formatDistanceKm(customRadiusKm, locale)}
            </Text>
            <TextInput
              value={String(customRadiusKm)}
              keyboardType="number-pad"
              onChangeText={(v) => {
                const n = Number(v.replace(/\D/g, ""));
                if (Number.isNaN(n)) return;
                const clamped = Math.min(
                  CUSTOM_RADIUS_MAX_KM,
                  Math.max(CUSTOM_RADIUS_MIN_KM, n),
                );
                setCustomRadiusKm(clamped);
                setFiltersDirty(true);
              }}
              onEndEditing={() => {
                setFiltersDirty(true);
              }}
              style={styles.radiusInput}
              accessibilityLabel={t("search.customRadius")}
            />
            <Text style={styles.hint}>{t("search.customRadiusHint")}</Text>
          </View>
        )}

        <Text style={styles.label}>{t("search.weatherGoal")}</Text>
        <View style={styles.goals}>
          {GOALS.map((g) => {
            const active = goal === g;
            return (
              <Pressable
                key={g}
                onPress={() => {
                  setGoal(g);
                  // Goal chips apply immediately (and use current pending distance/dates).
                  if (selectedPlace) void runDiscover(selectedPlace, g);
                }}
                accessibilityState={{ selected: active }}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {t(`search.goals.${g}`)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Pressable
          onPress={onSearch}
          disabled={loading || locating || !apiReady}
          accessibilityRole="button"
          accessibilityLabel={t("a11y.searchDestinations")}
          style={[
            styles.searchBtn,
            (loading || locating || !apiReady) && styles.disabled,
            filtersDirty && styles.searchBtnDirty,
          ]}
        >
          {loading ? (
            <ActivityIndicator color={colors.onAccent} />
          ) : (
            <>
              <FontAwesome name="search" size={16} color={colors.onAccent} />
              <Text style={styles.searchBtnText}>
                {filtersDirty ? t("search.updateResults") : t("search.search")}
              </Text>
            </>
          )}
        </Pressable>
      </View>

      {showPendingBanner ? (
        <View style={styles.pendingBanner} accessibilityRole="text">
          <Text style={styles.pendingText}>{t("search.pendingUpdate")}</Text>
          <Pressable
            onPress={onSearch}
            disabled={loading || !apiReady}
            style={styles.pendingBtn}
          >
            <Text style={styles.pendingBtnText}>
              {loading ? t("search.searching") : t("search.updateResults")}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {coarseHint && !error && (
        <Text style={styles.status}>{t("location.coarseHint")}</Text>
      )}

      {error && (
        <Text
          style={showingCached ? styles.offlineBanner : styles.error}
          accessibilityRole="alert"
        >
          {error}
        </Text>
      )}

      {paywalled && (
        <SoftPaywall
          quota={quota}
          onRedeemed={() => {
            setPaywalled(false);
            if (selectedPlace) void runDiscover(selectedPlace, goal);
          }}
        />
      )}

      {quota && !paywalled && (
        <QuotaHint
          remaining={quota.remaining}
          limit={quota.limit}
          kind={quota.kind}
        />
      )}

      {locating && !result && (
        <Text style={styles.status}>
          {locatingMode === "precise"
            ? t("location.detecting")
            : t("location.detectingCoarse")}
        </Text>
      )}

      {result && (
        <View style={styles.results}>
          <View style={styles.resultsHeader}>
            <Text style={styles.resultsTitle}>
              {t("home.bestWeather")} · {result.dateLabel}
            </Text>
            <Text style={styles.resultsMeta}>
              {result.dateRangeLabel} ·{" "}
              {t("home.withinOf", {
                radius: formatDistanceKm(result.radiusKm, locale),
                place: result.origin.placeName,
              })}
              {result.destinations.length > 0
                ? ` · ${t("home.places", { count: result.destinations.length })}`
                : ""}
            </Text>

            <Pressable
              style={styles.rankingHint}
              accessibilityRole="button"
              accessibilityLabel={rankingDetails}
              onPress={() =>
                Alert.alert(t(`search.goals.${result.weatherGoal}`), rankingDetails)
              }
            >
              <FontAwesome name="question-circle-o" size={16} color={colors.secondary} />
              {pick ? (
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={{ color: colors.secondary, fontWeight: "700" }}>{pick.title}</Text>
                  <Text style={styles.resultsMeta}>{pick.facts}</Text>
                  {pick.comparison && <Text style={styles.resultsMeta}>{pick.comparison}</Text>}
                  <Text style={styles.resultsMeta}>{pick.detail}</Text>
                  <Text style={styles.resultsMeta}>{rankingHint}</Text>
                </View>
              ) : (
                <Text style={styles.rankingHintText}>{rankingHint}</Text>
              )}
            </Pressable>

            {(result.originCurrent || result.originForecast) && (
              <View style={styles.originChips}>
                {result.originCurrent && (
                  <View style={styles.originChip}>
                    <Text style={styles.originChipLabel}>
                      {t("home.nowIn", { name: result.origin.name })}
                    </Text>
                    <Text style={styles.originChipValue}>
                      {Math.round(result.originCurrent.temperatureC)}°C ·{" "}
                      {translateCondition(result.originCurrent.condition)}
                    </Text>
                  </View>
                )}
                {result.originForecast && (
                  <View style={[styles.originChip, styles.originChipForecast]}>
                    <Text
                      style={[styles.originChipLabel, styles.originChipForecastLabel]}
                    >
                      {t("home.forecastIn", {
                        label: result.dateLabel,
                        name: result.origin.name,
                      })}
                    </Text>
                    <Text style={styles.originChipValue}>
                      {Math.round(result.originForecast.tempMinC)}–
                      {Math.round(result.originForecast.tempMaxC)}°C ·{" "}
                      {translateCondition(result.originForecast.condition)}
                    </Text>
                  </View>
                )}
              </View>
            )}
          </View>

          {result.destinations.length === 0 ? (
            <Text style={styles.empty}>{t(result.forecastUnavailable ? "home.noForecastCoverage" : "home.noDestinations")}</Text>
          ) : (
            result.destinations.map((dest, index) => (
              <DestinationCard
                key={dest.id}
                destination={dest}
                rank={index + 1}
              />
            ))
          )}
        </View>
      )}
    </ScrollView>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 20, paddingBottom: 48, gap: 14 },
  brand: {
    fontSize: 30,
    fontWeight: "800",
    color: colors.primary,
  },
  headline: {
    fontSize: 28,
    fontWeight: "700",
    color: colors.onSurface,
    lineHeight: 34,
  },
  subhead: {
    fontSize: 16,
    color: colors.onSurfaceVariant,
    lineHeight: 22,
    marginBottom: 4,
  },
  tagline: {
    fontSize: 15,
    color: colors.onSurfaceVariant,
    lineHeight: 22,
    marginBottom: 8,
  },
  taglineLink: {
    fontSize: 15,
    color: colors.primary,
    fontWeight: "600",
    textDecorationLine: "underline",
  },
  banner: {
    backgroundColor: "rgba(186, 26, 26, 0.08)",
    borderRadius: 14,
    padding: 14,
    gap: 4,
  },
  bannerText: { color: colors.error, fontWeight: "600" },
  bannerHint: { color: colors.onSurfaceVariant, fontSize: 13 },
  panel: {
    backgroundColor: colors.surfaceLowest,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    gap: 10,
    shadowColor: "#000",
    shadowOpacity: 0.07,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 3,
  },
  label: {
    marginTop: 4,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.4,
    color: colors.onSurfaceVariant,
    textTransform: "uppercase",
  },
  inputRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  input: {
    flex: 1,
    minHeight: 52,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceContainer,
    paddingHorizontal: 14,
    fontSize: 17,
    fontWeight: "600",
    color: colors.onSurface,
  },
  geoBtn: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: colors.surfaceContainer,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  suggestions: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceLowest,
    overflow: "hidden",
  },
  suggestion: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.outlineVariant,
  },
  suggestionText: { flex: 1, color: colors.onSurface, fontSize: 15 },
  suggestionHint: {
    padding: 12,
    color: colors.onSurfaceVariant,
    fontSize: 14,
  },
  chipRow: { gap: 8, paddingVertical: 2 },
  goals: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceContainer,
    justifyContent: "center",
  },
  chipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.28,
    shadowRadius: 6,
    elevation: 3,
  },
  chipLocked: {
    opacity: 0.55,
  },
  chipText: { fontWeight: "600", color: colors.onSurface, fontSize: 13 },
  chipTextActive: { color: colors.onPrimary },
  chipTextLocked: { color: colors.onSurfaceVariant },
  dateRangeHint: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.onSurfaceVariant,
    marginTop: -4,
  },
  customDates: { flexDirection: "row", gap: 10 },
  customDateField: { flex: 1, gap: 4 },
  customDateLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.onSurfaceVariant,
    textTransform: "uppercase",
  },
  dateInput: {
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceContainer,
    paddingHorizontal: 12,
    fontSize: 15,
    fontWeight: "600",
    color: colors.onSurface,
  },
  customRadius: { gap: 6 },
  customRadiusLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.onSurface,
  },
  radiusInput: {
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceContainer,
    paddingHorizontal: 12,
    fontSize: 16,
    color: colors.onSurface,
  },
  hint: { fontSize: 10, lineHeight: 14, color: colors.outline },
  searchBtn: {
    marginTop: 8,
    minHeight: 54,
    borderRadius: 16,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 10,
  },
  searchBtnDirty: {
    borderWidth: 2,
    borderColor: colors.primary,
  },
  searchBtnText: {
    color: colors.onAccent,
    fontSize: 16,
    fontWeight: "700",
  },
  pendingBanner: {
    marginTop: 12,
    marginBottom: 4,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.primary + "40",
    backgroundColor: colors.surfaceLowest,
    gap: 10,
  },
  pendingText: {
    fontSize: 14,
    fontWeight: "600",
    color: colors.onSurface,
    lineHeight: 20,
  },
  pendingBtn: {
    alignSelf: "flex-start",
    backgroundColor: colors.primary,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  pendingBtnText: {
    color: colors.onPrimary,
    fontSize: 14,
    fontWeight: "700",
  },
  disabled: { opacity: 0.55 },
  error: { color: colors.error, fontWeight: "600" },
  offlineBanner: {
    color: colors.onSurface,
    backgroundColor: "rgba(234, 179, 8, 0.15)",
    borderWidth: 1,
    borderColor: "rgba(234, 179, 8, 0.45)",
    borderRadius: 12,
    padding: 12,
    fontWeight: "600",
    overflow: "hidden",
  },
  status: { color: colors.onSurfaceVariant },
  results: { marginTop: 8, gap: 14 },
  resultsHeader: {
    backgroundColor: "rgba(252, 248, 255, 0.95)",
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    gap: 8,
  },
  resultsTitle: {
    fontSize: 22,
    fontWeight: "700",
    color: colors.onSurface,
  },
  resultsMeta: { color: colors.onSurfaceVariant, lineHeight: 20 },
  rankingHint: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    marginTop: 2,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceContainer,
  },
  rankingHintText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: colors.onSurfaceVariant,
  },
  originChips: { gap: 8, marginTop: 4 },
  originChip: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceLowest,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  originChipForecast: {
    backgroundColor: "rgba(0, 101, 145, 0.08)",
    borderColor: "rgba(0, 101, 145, 0.2)",
  },
  originChipLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.onSurfaceVariant,
    textTransform: "uppercase",
  },
  originChipForecastLabel: { color: colors.secondary },
  originChipValue: {
    marginTop: 2,
    fontSize: 15,
    fontWeight: "700",
    color: colors.onSurface,
  },
  empty: { color: colors.onSurfaceVariant, paddingVertical: 8 },
});
}
