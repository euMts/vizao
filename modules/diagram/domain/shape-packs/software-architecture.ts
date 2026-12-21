import { iconShapes } from "../shape-definition";

export const softwareArchitecture = {
  id: "software-architecture", name: "Software Architecture",
  shapes: iconShapes("software-architecture", {
    "architecture.client": {
      name: "Client", description: "Application that initiates requests.",
      asset: "software-architecture/client.svg", tags: ["frontend", "consumer", "user agent"],
    },
    "architecture.person": {
      name: "Person", description: "Human actor, such as a user, customer or client, who interacts with the system.",
      asset: "software-architecture/person.svg", tags: ["user", "client", "customer", "actor", "stick figure"],
      aliases: ["User", "Actor", "Customer"],
    },
    "architecture.server": {
      name: "Server", description: "Host that serves requests or runs application workloads.",
      asset: "software-architecture/server.svg", tags: ["host", "backend", "compute"],
    },
    "architecture.api": {
      name: "API", description: "Programmatic interface for exchanging data between applications.",
      asset: "software-architecture/api.svg", tags: ["REST", "GraphQL", "RPC", "endpoint"],
    },
    "architecture.api-gateway": {
      name: "API Gateway", description: "Entry point that routes and governs requests to upstream APIs.",
      asset: "software-architecture/api-gateway.svg", tags: ["reverse proxy", "ingress", "routing"],
    },
    "architecture.microservice": {
      name: "Microservice", description: "Independently deployable service for a business capability.",
      asset: "software-architecture/microservice.svg", tags: ["distributed systems", "backend", "service"],
    },
    "architecture.worker": {
      name: "Worker", description: "Background process that performs jobs asynchronously.",
      asset: "software-architecture/worker.svg", tags: ["queue consumer", "jobs", "background process"],
    },
    "architecture.web-application": {
      name: "Web Application", description: "Application used through a web browser.",
      asset: "software-architecture/web-application.svg", tags: ["frontend", "browser", "SPA"],
    },
    "architecture.mobile-application": {
      name: "Mobile Application", description: "Application installed on a mobile device.",
      asset: "software-architecture/mobile-application.svg", tags: ["iOS", "Android", "mobile client"],
    },
    "architecture.external-service": {
      name: "External Service", description: "Dependency hosted or operated outside the system.",
      asset: "software-architecture/external-service.svg", tags: ["third party", "SaaS", "integration"],
    },
  }),
};
