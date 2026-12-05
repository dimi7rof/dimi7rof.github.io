# Heating Monitoring

Live demo: https://dimi7rof.github.io/

Heating Monitoring is a dashboard for tracking how a pellet-heating system performs over time and how it behaves in the house right now. It combines live climate readings with the recorded heating history and turns them into charts, KPIs, and predictions.

## What it shows

- **Live climate telemetry** — indoor floor and room temperatures, outdoor temperature, hot and cold water temperatures, humidity, and pressure for the selected time range.
- **Current season overview** — recorded pellet consumption, heating cost, working hours, average burn rate, and pellet stock.
- **Pellet inventory** — remaining bags, stock level, estimated autonomy, and predicted run-out date.
- **Consumption charts** — pellet consumption over time, moving averages, temperature versus consumption, and cost per day.
- **Efficiency analysis** — consumption per degree-day, normalized comparisons between seasons, and the effect of different burner settings.
- **Season comparison and history** — side-by-side season trends and a detailed table of past readings.
- **Multi-language UI** — Bulgarian and English, with CSV/PNG chart export and responsive layouts.

## Data source and architecture

The readings come from **four ESP32 devices placed around the house**. They provide the live temperature, water, humidity, and pressure telemetry shown in the dashboard.

**Google Sheets is used as both the database and the backend.** Historical readings and season data are stored in spreadsheet tabs, and a Google Apps Script web app exposes that data as JSON for the frontend.

```text
4× ESP32 sensors → Google Sheets → Google Apps Script JSON API → Angular dashboard
```

## Tech stack

- Angular 22
- TypeScript
- Chart.js
- Google Sheets + Google Apps Script
- GitHub Pages for hosting

## Running locally

```bash
npm install --legacy-peer-deps
npm start
```

The app is then available at `http://localhost:4200`.

To create a production build:

```bash
npm run build
```

The API endpoints and optional API key are configured in `src/environments/environment.ts`.

Also includes Todor's CV.
