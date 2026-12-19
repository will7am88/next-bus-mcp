# Next-Bus UK MCP Server

Model Context Protocol (MCP) server for [Next-Bus.uk](https://next-bus.uk): live UK bus departures, stop search, daily timetables, route stops, journey planning, fares, and disruption alerts across Great Britain.

No API key required. All tools are read-only.

## Remote Endpoint (Streamable HTTP)

Connect any MCP client directly to the hosted endpoint:

```
https://next-bus.uk/mcp
```

Example MCP client configuration:

```json
{
  "mcpServers": {
    "next-bus-uk": {
      "url": "https://next-bus.uk/mcp"
    }
  }
}
```

## Local Usage (stdio)

```bash
npm install
npm run build
node dist/index.js
```

Or run the HTTP transport locally on port 3038:

```bash
node dist/index.js --http
```

## Available Tools

| Tool | Description |
| --- | --- |
| `search_stops` | Search UK bus stops by postcode, town, street, landmark, or UK coordinates |
| `get_stop_info` | Get metadata and Next-Bus.uk link for a stop by ATCO/NaPTAN code |
| `get_live_departures` | Get live real-time and scheduled departures (TfL in London, UK live feeds, BODS, GTFS nationwide) |
| `get_timetable` | Get today's scheduled timetable for a stop, optionally filtered by route |
| `get_route_details` | Get the ordered stop sequence and next departures for a bus route |
| `plan_bus_journey` | Find direct bus routes and journey options between two UK stops |
| `get_fares_and_disruptions` | Get fare guidance and live service disruptions for a stop or route |

## Security and Reliability

- Strictly read-only tools with input bounds validation via Zod
- Upstream base URL locked to `https://next-bus.uk` with redirects disabled
- Built-in short-TTL response caching and per-IP rate limiting on HTTP `/mcp`

## License

MIT
