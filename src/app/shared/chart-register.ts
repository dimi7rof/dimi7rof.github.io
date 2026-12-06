import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Filler,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  ScatterController,
  TimeScale,
  Tooltip,
} from 'chart.js';
import 'chartjs-adapter-date-fns';

/**
 * Register only the Chart.js pieces the app actually draws.
 * `Chart.register(...registerables)` pulled every controller and scale into the
 * initial dashboard chunk.
 */
Chart.register(
  LineController,
  BarController,
  ScatterController,
  CategoryScale,
  LinearScale,
  TimeScale,
  PointElement,
  LineElement,
  BarElement,
  Tooltip,
  Legend,
  Filler,
);
