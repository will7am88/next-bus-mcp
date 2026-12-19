import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  VERSION,
  NextBusError,
  fetchNextBusJson,
  redactErrors,
  sanitizeText,
  validateAtco,
  validateRoute,
  validateUkCoords,
} from "./api.js";

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

interface StopItem {
  atcoCode?: string;
  name?: string;
  indicator?: string;
  latitude?: number;
  longitude?: number;
  distance?: number;
  towards?: string;
  town?: string;
  routes?: string[];
  mode?: string;
}

interface DepartureItem {
  service?: string;
  destination?: string;
  scheduled?: string;
  expected?: string;
  status?: string;
  mode?: string;
  platform?: string;
  timeToStation?: number;
  operator?: string;
  dataSource?: string;
  isLastTonight?: boolean;
}

function okJson(payload: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function errResult(err: unknown) {
  const msg =
    err instanceof NextBusError
      ? err.message
      : redactErrors(err instanceof Error ? err.message : String(err));
  return {
    isError: true,
    content: [{ type: "text" as const, text: `Error: ${msg}` }],
  };
}

function stopUrl(atco: string): string {
  return `https://next-bus.uk/stop/${encodeURIComponent(atco)}`;
}

export function createServer() {
  const server = new McpServer({
    name: "next-bus-mcp",
    version: VERSION,
  });

  // 1. search_stops
  server.registerTool(
    "search_stops",
    {
      title: "Search UK Bus Stops",
      description:
        "Search UK bus stops by postcode, town, street, landmark, or UK latitude/longitude coordinates. Returns ATCO stop codes, names, directions, distances, and routes served.",
      inputSchema: {
        query: z
          .string()
          .max(100)
          .optional()
          .describe("UK postcode, town, street, or stop name (for example 'SW1A 1AA', 'Bristol Temple Meads', or 'Oxford Street')."),
        lat: z.number().min(49.0).max(61.5).optional().describe("UK latitude (use together with lon for nearby stop search)."),
        lon: z.number().min(-9.0).max(2.5).optional().describe("UK longitude (use together with lat for nearby stop search)."),
        limit: z.number().int().min(1).max(30).default(10).describe("Maximum number of stops to return (1 to 30, default 10)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ query, lat, lon, limit }) => {
      try {
        const cleanQuery = query ? sanitizeText(query, 100) : undefined;
        const coords = validateUkCoords(lat, lon);
        if (!cleanQuery && coords.lat === undefined) {
          throw new NextBusError("Provide either query (postcode, place, or stop name) or both lat and lon");
        }

        const data = await fetchNextBusJson<{ stops?: StopItem[] }>(
          "/api/search-stops",
          cleanQuery ? { query: cleanQuery } : { lat: coords.lat, lon: coords.lon },
          60_000
        );

        const rawStops = Array.isArray(data.stops) ? data.stops : [];
        const stops = rawStops.slice(0, limit).map((s) => ({
          atcoCode: s.atcoCode ?? "",
          name: s.name ?? "",
          indicator: s.indicator || undefined,
          towards: s.towards || undefined,
          town: s.town || undefined,
          latitude: s.latitude,
          longitude: s.longitude,
          distanceMeters: typeof s.distance === "number" ? Math.round(s.distance) : undefined,
          routes: Array.isArray(s.routes) ? s.routes : undefined,
          mode: s.mode || undefined,
          url: s.atcoCode ? stopUrl(s.atcoCode) : undefined,
        }));

        return okJson({
          count: stops.length,
          totalMatched: rawStops.length,
          stops,
        });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 2. get_stop_info
  server.registerTool(
    "get_stop_info",
    {
      title: "Get UK Bus Stop Info",
      description:
        "Get details for a specific UK bus stop by its ATCO or NaPTAN code, including stop name, indicator, coordinates, direction, and Next-Bus.uk link.",
      inputSchema: {
        atco: z.string().min(4).max(20).describe("UK stop ATCO or NaPTAN code (for example '490004555P' or '0100BRA10793')."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ atco }) => {
      try {
        const cleanAtco = validateAtco(atco, "atco");
        const data = await fetchNextBusJson<{ stop?: StopItem }>(
          "/api/stop-info",
          { atco: cleanAtco },
          300_000
        );
        if (!data.stop) {
          throw new NextBusError(`Stop not found for ATCO code ${cleanAtco}`, 404);
        }
        return okJson({
          stop: {
            ...data.stop,
            url: stopUrl(data.stop.atcoCode || cleanAtco),
          },
        });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 3. get_live_departures
  server.registerTool(
    "get_live_departures",
    {
      title: "Get Live UK Bus Departures",
      description:
        "Get live real-time and scheduled bus departures for a UK bus stop using its ATCO code. Uses TfL live data in London and UK live feeds, BODS, and GTFS timetables across Great Britain.",
      inputSchema: {
        atco: z.string().min(4).max(20).describe("UK stop ATCO code (get one first using search_stops)."),
        lat: z.number().min(49.0).max(61.5).optional().describe("Optional stop latitude to assist regional timetable fallback."),
        lon: z.number().min(-9.0).max(2.5).optional().describe("Optional stop longitude to assist regional timetable fallback."),
        limit: z.number().int().min(1).max(30).default(15).describe("Maximum number of upcoming departures to return (1 to 30, default 15)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ atco, lat, lon, limit }) => {
      try {
        const cleanAtco = validateAtco(atco, "atco");
        const coords = validateUkCoords(lat, lon);
        const data = await fetchNextBusJson<{
          departures?: DepartureItem[];
          source?: string;
          message?: string;
        }>(
          "/api/departures",
          { stop: cleanAtco, lat: coords.lat, lon: coords.lon },
          20_000
        );

        const rawDeps = Array.isArray(data.departures) ? data.departures : [];
        const departures = rawDeps.slice(0, limit).map((d) => ({
          service: d.service ?? "",
          destination: d.destination ?? "",
          status: d.status ?? "",
          expected: d.expected ?? undefined,
          scheduled: d.scheduled ?? undefined,
          minutesAway:
            typeof d.timeToStation === "number" ? Math.max(0, Math.round(d.timeToStation / 60)) : undefined,
          operator: d.operator || undefined,
          platform: d.platform || undefined,
          dataSource: d.dataSource || data.source || undefined,
          isLastTonight: Boolean(d.isLastTonight),
        }));

        return okJson({
          stop: cleanAtco,
          url: stopUrl(cleanAtco),
          count: departures.length,
          totalAvailable: rawDeps.length,
          source: data.source || departures[0]?.dataSource || undefined,
          message: data.message || undefined,
          departures,
        });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 4. get_timetable
  server.registerTool(
    "get_timetable",
    {
      title: "Get Today's Bus Timetable",
      description:
        "Get today's full scheduled bus timetable for a UK bus stop by ATCO code, optionally filtered to a single bus route number.",
      inputSchema: {
        atco: z.string().min(4).max(20).describe("UK stop ATCO code."),
        route: z.string().max(20).optional().describe("Optional route number filter (for example '11' or '52')."),
        lat: z.number().min(49.0).max(61.5).optional().describe("Optional stop latitude."),
        lon: z.number().min(-9.0).max(2.5).optional().describe("Optional stop longitude."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ atco, route, lat, lon }) => {
      try {
        const cleanAtco = validateAtco(atco, "atco");
        const cleanRoute = route ? validateRoute(route).toLowerCase() : undefined;
        const coords = validateUkCoords(lat, lon);

        const data = await fetchNextBusJson<{
          services?: Array<{ service?: string; destination?: string; operator?: string; times?: string[] }>;
          stop?: string;
        }>(
          "/api/timetable",
          { stop: cleanAtco, lat: coords.lat, lon: coords.lon },
          300_000
        );

        let services = Array.isArray(data.services) ? data.services : [];
        if (cleanRoute) {
          services = services.filter((s) => String(s.service ?? "").toLowerCase() === cleanRoute);
        }

        return okJson({
          stop: cleanAtco,
          url: stopUrl(cleanAtco),
          serviceCount: services.length,
          services: services.slice(0, 25),
        });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 5. get_route_details
  server.registerTool(
    "get_route_details",
    {
      title: "Get UK Bus Route Details",
      description:
        "Get the ordered list of stops and next scheduled departure times along a UK bus route, optionally anchored to a stop ATCO code or destination.",
      inputSchema: {
        route: z.string().min(1).max(20).describe("Bus route number or code (for example '11', '52', 'X1')."),
        atco: z.string().min(4).max(20).optional().describe("Optional stop ATCO code to disambiguate regional routes with the same number."),
        destination: z.string().max(80).optional().describe("Optional destination name to pick the direction of travel."),
        lat: z.number().min(49.0).max(61.5).optional().describe("Optional latitude to disambiguate regional routes."),
        lon: z.number().min(-9.0).max(2.5).optional().describe("Optional longitude to disambiguate regional routes."),
        limit: z.number().int().min(1).max(80).default(50).describe("Maximum number of stops along the route to return (1 to 80, default 50)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ route, atco, destination, lat, lon, limit }) => {
      try {
        const cleanRoute = validateRoute(route);
        const cleanAtco = atco ? validateAtco(atco, "atco") : undefined;
        const cleanDest = destination ? sanitizeText(destination, 80) : undefined;
        const coords = validateUkCoords(lat, lon);

        const data = await fetchNextBusJson<{
          route?: string;
          routeName?: string;
          operator?: string;
          direction?: string;
          stops?: Array<Record<string, unknown>>;
        }>(
          "/api/route-details",
          {
            route: cleanRoute,
            stop: cleanAtco,
            destination: cleanDest,
            lat: coords.lat,
            lon: coords.lon,
          },
          300_000
        );

        const rawStops = Array.isArray(data.stops) ? data.stops : [];
        return okJson({
          route: data.route ?? cleanRoute,
          routeName: data.routeName ?? cleanRoute,
          operator: data.operator || undefined,
          direction: data.direction || undefined,
          stopCount: rawStops.length,
          stops: rawStops.slice(0, limit),
        });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 6. plan_bus_journey
  server.registerTool(
    "plan_bus_journey",
    {
      title: "Plan UK Bus Journey",
      description:
        "Find direct bus routes and journey options between two UK bus stops using their ATCO codes.",
      inputSchema: {
        from_atco: z.string().min(4).max(20).describe("Origin bus stop ATCO code."),
        to_atco: z.string().min(4).max(20).describe("Destination bus stop ATCO code."),
        from_lat: z.number().min(49.0).max(61.5).optional().describe("Optional origin latitude."),
        from_lon: z.number().min(-9.0).max(2.5).optional().describe("Optional origin longitude."),
        to_lat: z.number().min(49.0).max(61.5).optional().describe("Optional destination latitude."),
        to_lon: z.number().min(-9.0).max(2.5).optional().describe("Optional destination longitude."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ from_atco, to_atco, from_lat, from_lon, to_lat, to_lon }) => {
      try {
        const from = validateAtco(from_atco, "from_atco");
        const to = validateAtco(to_atco, "to_atco");
        const fromCoords = validateUkCoords(from_lat, from_lon);
        const toCoords = validateUkCoords(to_lat, to_lon);

        const data = await fetchNextBusJson<Record<string, unknown>>(
          "/api/journey",
          {
            from,
            to,
            fromLat: fromCoords.lat,
            fromLon: fromCoords.lon,
            toLat: toCoords.lat,
            toLon: toCoords.lon,
          },
          60_000
        );

        return okJson({
          from,
          to,
          ...data,
        });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 7. get_fares_and_disruptions
  server.registerTool(
    "get_fares_and_disruptions",
    {
      title: "Get UK Bus Fares and Disruptions",
      description:
        "Check bus fare guidance and live service disruptions (where available, including TfL alerts in London) for a UK bus stop or route.",
      inputSchema: {
        atco: z.string().min(4).max(20).describe("UK bus stop ATCO code."),
        route: z.string().max(20).optional().describe("Optional bus route number (for example '11' or '52')."),
        to_atco: z.string().min(4).max(20).optional().describe("Optional destination stop ATCO code for point-to-point fare guidance."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ atco, route, to_atco }) => {
      try {
        const cleanAtco = validateAtco(atco, "atco");
        const cleanRoute = route ? validateRoute(route) : undefined;
        const cleanTo = to_atco ? validateAtco(to_atco, "to_atco") : undefined;

        const [faresResult, disruptionsResult] = await Promise.allSettled([
          fetchNextBusJson<Record<string, unknown>>(
            "/api/fares",
            { atco: cleanAtco, route: cleanRoute, to: cleanTo },
            300_000
          ),
          fetchNextBusJson<Record<string, unknown>>(
            "/api/disruptions",
            { stop: cleanAtco, routes: cleanRoute },
            60_000
          ),
        ]);

        return okJson({
          stop: cleanAtco,
          route: cleanRoute || undefined,
          url: stopUrl(cleanAtco),
          fares:
            faresResult.status === "fulfilled"
              ? faresResult.value
              : { available: false, error: redactErrors(String(faresResult.reason?.message ?? faresResult.reason)) },
          disruptions:
            disruptionsResult.status === "fulfilled"
              ? disruptionsResult.value
              : { disruptions: [], error: redactErrors(String(disruptionsResult.reason?.message ?? disruptionsResult.reason)) },
        });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  return server;
}
