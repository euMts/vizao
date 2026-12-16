import { iconShapes } from "../shape-definition";

export const observability = {
  id: "observability", name: "Observability",
  shapes: iconShapes("observability", {
    "technology.prometheus": {
      name: "Prometheus", description: "Time-series monitoring and alerting toolkit.",
      asset: "observability/prometheus.svg", tags: ["monitoring", "metrics", "alerting", "PromQL"],
    },
    "technology.opentelemetry": {
      name: "OpenTelemetry", description: "Instrumentation and collection for traces, metrics and logs.",
      asset: "observability/opentelemetry.svg", tags: ["OTel", "telemetry", "instrumentation", "tracing", "metrics", "logs"],
    },
    "technology.jaeger": {
      name: "Jaeger", description: "Distributed tracing backend for monitoring request flows.",
      asset: "observability/jaeger.svg", tags: ["distributed tracing", "spans", "traces"],
    },
  }),
};
