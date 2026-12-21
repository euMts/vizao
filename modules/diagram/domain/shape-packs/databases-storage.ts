import { iconShapes } from "../shape-definition";

export const databasesStorage = {
  id: "databases-storage", name: "Databases & Storage",
  shapes: iconShapes("databases-storage", {
    "technology.postgresql": {
      name: "PostgreSQL", description: "Open-source relational database.",
      asset: "databases-storage/postgresql.svg", tags: ["SQL", "relational database", "persistence"], aliases: ["Postgres"],
    },
    "technology.mongodb": {
      name: "MongoDB", description: "Document-oriented NoSQL database represented by a generic document storage icon.",
      asset: "databases-storage/mongodb.svg", tags: ["NoSQL", "document database", "database", "persistence"], aliases: ["Mongo", "Mongo DB"],
    },
    "technology.redis": {
      name: "Redis", description: "In-memory data store and cache represented by a generic database icon.",
      asset: "databases-storage/redis.svg", tags: ["cache", "key-value", "in-memory", "database"], aliases: ["Redis cache", "Redis database"],
    },
    "technology.mysql": {
      name: "MySQL", description: "Open-source relational database represented by a generic database icon.",
      asset: "databases-storage/mysql.svg", tags: ["SQL", "relational database", "database", "persistence"], aliases: ["My SQL"],
    },
    "technology.sqlite": {
      name: "SQLite", description: "Embedded relational database stored in a local file.",
      asset: "databases-storage/sqlite.svg", tags: ["SQL", "embedded database", "persistence"],
    },
  }),
};
