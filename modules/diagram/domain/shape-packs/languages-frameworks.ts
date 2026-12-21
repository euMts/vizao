import { iconShapes } from "../shape-definition";

const category = "languages-frameworks";

export const languagesFrameworks = {
  id: category, name: "Languages & Frameworks",
  shapes: iconShapes(category, {
    "technology.javascript": {
      name: "JavaScript", subcategory: "Languages", description: "Scripting language for browsers and servers.",
      asset: "languages-frameworks/javascript.svg", tags: ["language", "ECMAScript", "browser", "frontend"], aliases: ["JS", "ECMAScript"],
    },
    "technology.typescript": {
      name: "TypeScript", subcategory: "Languages", description: "Typed superset of JavaScript that compiles to JavaScript.",
      asset: "languages-frameworks/typescript.svg", tags: ["language", "types", "frontend", "backend"], aliases: ["TS"],
    },
    "technology.python": {
      name: "Python", subcategory: "Languages", description: "General-purpose language for services, data and automation.",
      asset: "languages-frameworks/python.svg", tags: ["language", "data", "scripting", "backend"], aliases: ["py"],
    },
    "technology.go": {
      name: "Go", subcategory: "Languages", description: "Compiled language for concurrent network services.",
      asset: "languages-frameworks/go.svg", tags: ["language", "golang", "backend", "concurrency"], aliases: ["Golang"],
    },
    "technology.rust": {
      name: "Rust", subcategory: "Languages", description: "Systems language focused on memory safety and performance.",
      asset: "languages-frameworks/rust.svg", tags: ["language", "systems", "backend", "performance"], aliases: ["rs"],
    },
    "technology.php": {
      name: "PHP", subcategory: "Languages", description: "Server-side scripting language for web applications.",
      asset: "languages-frameworks/php.svg", tags: ["language", "web", "backend", "server"],
    },
    "technology.ruby": {
      name: "Ruby", subcategory: "Languages", description: "Dynamic language for web applications and scripting.",
      asset: "languages-frameworks/ruby.svg", tags: ["language", "scripting", "backend", "web"], aliases: ["rb"],
    },
    "technology.kotlin": {
      name: "Kotlin", subcategory: "Languages", description: "JVM, Android and multiplatform language.",
      asset: "languages-frameworks/kotlin.svg", tags: ["language", "JVM", "Android", "backend"], aliases: ["kt"],
    },
    "technology.nodejs": {
      name: "Node.js", subcategory: "Runtimes & frameworks", description: "JavaScript runtime for servers and tooling.",
      asset: "languages-frameworks/nodejs.svg", tags: ["runtime", "JavaScript", "backend", "server"], aliases: ["Node", "NodeJS"],
    },
    "technology.react": {
      name: "React", subcategory: "Runtimes & frameworks", description: "Library for building user interfaces from components.",
      asset: "languages-frameworks/react.svg", tags: ["frontend", "UI", "components", "JavaScript"], aliases: ["ReactJS"],
    },
    "technology.nextjs": {
      name: "Next.js", subcategory: "Runtimes & frameworks", description: "React framework with server rendering and routing.",
      asset: "languages-frameworks/nextjs.svg", tags: ["frontend", "React", "SSR", "fullstack"], aliases: ["Next", "NextJS"],
    },
    "technology.angular": {
      name: "Angular", subcategory: "Runtimes & frameworks", description: "TypeScript framework for web applications.",
      asset: "languages-frameworks/angular.svg", tags: ["frontend", "TypeScript", "SPA", "components"],
    },
    "technology.vuejs": {
      name: "Vue.js", subcategory: "Runtimes & frameworks", description: "Progressive framework for building user interfaces.",
      asset: "languages-frameworks/vuejs.svg", tags: ["frontend", "UI", "components", "JavaScript"], aliases: ["Vue"],
    },
    "technology.laravel": {
      name: "Laravel", subcategory: "Runtimes & frameworks", description: "PHP framework for web applications and APIs.",
      asset: "languages-frameworks/laravel.svg", tags: ["PHP", "backend", "web", "MVC"],
    },
    "technology.spring": {
      name: "Spring", subcategory: "Runtimes & frameworks", description: "Java framework for enterprise services, including Spring Boot.",
      asset: "languages-frameworks/spring.svg", tags: ["Java", "backend", "microservices", "JVM"], aliases: ["Spring Boot", "Spring Framework"],
    },
    "technology.django": {
      name: "Django", subcategory: "Runtimes & frameworks", description: "Python web framework with ORM and admin.",
      asset: "languages-frameworks/django.svg", tags: ["Python", "backend", "web", "MVC"],
    },
    "technology.fastapi": {
      name: "FastAPI", subcategory: "Runtimes & frameworks", description: "Python framework for typed HTTP APIs.",
      asset: "languages-frameworks/fastapi.svg", tags: ["Python", "API", "backend", "async"],
    },
    "technology.express": {
      name: "Express", subcategory: "Runtimes & frameworks", description: "Minimal Node.js web framework for HTTP APIs.",
      asset: "languages-frameworks/express.svg", tags: ["Node.js", "API", "backend", "middleware"], aliases: ["Express.js", "ExpressJS"],
    },
  }),
};
