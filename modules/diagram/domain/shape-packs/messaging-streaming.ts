import { iconShapes } from "../shape-definition";

const category = "messaging-streaming";

export const messagingStreaming = {
  id: category, name: "Messaging & Streaming",
  shapes: iconShapes(category, {
    "technology.kafka": {
      name: "Apache Kafka", description: "Distributed event streaming platform and durable log.",
      asset: "messaging-streaming/kafka.svg", tags: ["event streaming", "messaging", "distributed log", "pub/sub"],
    },
    "technology.nats": {
      name: "NATS", description: "Messaging system with publish/subscribe and JetStream persistence.",
      asset: "messaging-streaming/nats.svg", tags: ["messaging", "pub/sub", "JetStream", "streaming"],
    },
    "technology.rabbitmq": {
      name: "RabbitMQ",
      description: "Message broker that routes messages from exchanges to queues.",
      asset: "messaging-streaming/rabbitmq.svg",
      tags: ["AMQP", "message broker", "queue", "exchange", "messaging", "pub/sub"],
      legacyGeometricNode: true,
    },
  }),
};
