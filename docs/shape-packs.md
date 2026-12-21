# Shape Packs

The editor links each saved node's `type` to a stable shape ID. [The registry](../modules/diagram/domain/shapes.ts) validates and exposes the definitions from [the packs](../modules/diagram/domain/shape-packs). The same definitions drive creation, previews, contextual controls, validation and geometry. Basic shapes, Flowcharts, Diagrams, Arrows and symbols, and Text retain their existing IDs and perimeter locations.

## Add a shape

1. Put the definition in its pack. Assign a stable ID such as `technology.postgresql` or `aws.s3`. Use the display name for labels and translations. Reordering categories and renaming a display label should leave the ID and saved geometry intact.
2. Add a description of what the element represents and tags that describe its function. Add `aliases` for alternative spellings or acronyms when helpful. The pack supplies the category. Use `subcategory` for a group inside the pack and a vendor for a provider catalog. Search indexes these fields and accepts multiple terms.
3. Use `iconShapes` for an icon above an editable label. The common defaults are 128 × 80 canvas units and a minimum of 56 × 44. The definition enables label formatting, resize, rotation and connections. The icon fits its available area at its own aspect ratio. Node dimensions can change independently and the label keeps its font size. When a card is created, its label or font size changes, or Assistant or MCP tools resize it, the domain grows the card's height, keeping its vertical center, until the wrapped label fits below the icon. It never shrinks a card, and saved cards keep their dimensions until their label changes. The editor measures with the browser; programmatic commands without a measurer use a conservative estimate. The rectangle covers both parts and provides four magnetic ports and a continuous perimeter. A label with more than one line turns the card into a detail card: a small icon in the top-left corner, sized from the font, and a left-aligned label beside it whose first line is bold, for example a route followed by what it returns. A detail card draws a rounded frame with the default white fill and soft border, and its fill and border can be changed like a geometric shape. Those colors are saved with the card and are not drawn while its label has a single line. The same growth rule fits that layout, but a detail card first grows wider around its center, up to 480 canvas units, so its longest word is not split; a longer word wraps inside the card. Shift+Enter inserts a line break while editing the label inline; Enter still confirms it.
4. Use `shape()` for a geometric definition with explicit dimensions, capabilities, paint defaults and normalized clockwise outline. Keep the outline deterministic and simple. Geometric shapes and containers default to a 0.5 border width so card frames stay distinct from connection lines. The existing Text renderer supports content sizing per axis. The diagram Container shape uses the geometric frame. Semantic architecture containers set `capabilities.container` and store children with `parentId`; they are not inferred from overlap.
5. For a new pack, create a file under `modules/diagram/domain/shape-packs` and add its export to `shapePacks` in the registry. The sidebar shows packs and subcategories that contain results. Existing editor components need no new conditionals.
6. Extend [the registry and integration tests](../tests/diagram-shape-packs.test.ts) for new behaviors. Run `npm test`, `npm run lint`, `npm run typecheck` and `npm run build`. For a new representation, exercise resizing from both axes, inline editing, saved attachments and the Geometry panel.

## Add an asset

Choose **Request an icon** next to **Icon credits** in the shape library to suggest artwork through the existing GitHub feature request form. Include the technology, the original asset URL, and its license if available.

Use the project's official SVG or a pinned, reputable asset source. Keep its colors, proportions and original visual identity. Confirm the artwork's redistribution terms and trademark policy independently. Store SVGs by pack under [the asset directory](../modules/diagram/assets/shape-packs), and use the relative path in the definition and [manifest](../modules/diagram/assets/shape-packs/manifest.json). Record the technology, original source and URL, pinned version or revision, license, attribution, restrictions and trademark policy where available. Preserve notices in [licenses](../modules/diagram/assets/shape-packs/licenses). The sidebar links to the hosted credits page.

Clean the SVG as XML before reviewing the diff. Keep static vector paths, gradients, presentation attributes and a valid `viewBox`. If the source applies colors through CSS classes, transfer those colors to presentation attributes before removing the stylesheet. Preserve internal fragment references for gradients and clips. Remove scripts, event attributes, external references, embedded images, interactive elements and editor metadata. For NoDerivs artwork, preserve the vector body and distribute a different official variant if the source needs visual changes or contains unsafe content. The AWS SVGs wrap the unchanged vector bodies and their original dimensions from the AWS Labs v23.1 Mermaid distribution. Assets with unresolved terms stay out of the catalog by default.

The asset loader supplies local images to the editor in its initial response. With the editor already open, all catalog images work without network lookups, even when a category is opened for the first time offline. The library mounts previews only for expanded categories. Reopening the app and saving to MongoDB still require a connection to the host. No SVG contents or asset URLs enter saved diagrams or clipboard fragments.

## Domain and persistence

The schema stays at version 2. Older cards omit the optional `parentId`, `locked`, and `hidden` fields. The existing `type` field holds IDs such as `container.vpc`, `architecture.api`, `technology.postgresql` and `aws.s3`. Programmatic consumers can read `shapes` for descriptions, tags, default dimensions and capabilities, then call `createShape` and submit the same typed commands used by the editor. No AI-specific model or asset-generation integration is needed.

Registered IDs are stable. If a deployment encounters a diagram that references an unavailable definition, it rejects the entire load or write with an explicit message. The stored diagram and all its attachments remain intact. Clipboard import likewise rejects the whole fragment so partial geometry cannot enter a diagram.

## Initial catalog

The 25 original definitions include 24 library shapes and the Text tool. The following 78 definitions extend the catalog.

| Pack | Count | Elements |
| --- | ---: | --- |
| Containers | 5 | Environment, VPC, Subnet, Availability zone, Cluster |
| Software Architecture | 10 | Client, Person, Server, API, API Gateway, Microservice, Worker, Web Application, Mobile Application, External Service |
| Databases & Storage | 5 | PostgreSQL, MongoDB, Redis, MySQL, SQLite |
| Messaging & Streaming | 3 | Apache Kafka, NATS, RabbitMQ |
| Infrastructure & DevOps | 2 | Kubernetes, Jenkins |
| Observability | 3 | Prometheus, OpenTelemetry, Jaeger |
| Networking & Security | 5 | Firewall, Load Balancer, DNS, VPN, Proxy |
| Languages & Frameworks · Languages | 8 | JavaScript, TypeScript, Python, Go, Rust, PHP, Ruby, Kotlin |
| Languages & Frameworks · Runtimes & frameworks | 10 | Node.js, React, Next.js, Angular, Vue.js, Laravel, Spring, Django, FastAPI, Express |
| AWS · Compute | 5 | Amazon EC2, AWS Lambda, Amazon ECS, Amazon EKS, AWS Fargate |
| AWS · Storage | 3 | Amazon S3, Amazon EBS, Amazon EFS |
| AWS · Database | 4 | Amazon RDS, Amazon Aurora, Amazon DynamoDB, Amazon ElastiCache |
| AWS · Networking & Content Delivery | 5 | Amazon VPC, Amazon CloudFront, Amazon Route 53, Amazon API Gateway, Elastic Load Balancing |
| AWS · Application Integration | 4 | Amazon SQS, Amazon SNS, Amazon EventBridge, AWS Step Functions |
| AWS · Security & Identity | 4 | AWS IAM, AWS Secrets Manager, AWS WAF, AWS KMS |
| AWS · Management & Observability | 2 | Amazon CloudWatch, AWS CloudTrail |

Languages & Frameworks uses the Devicon v2.17.0 SVG distribution under its MIT notice, pinned like Apache Kafka. Each manifest entry records the mark owner, and the upstream brand policy where one was reviewed. React, Next.js, Vue.js, Spring, FastAPI and JavaScript record that their mark policy was not reviewed. The JavaScript artwork is the community logo, not an Oracle mark. Java and C#/.NET are left out pending review of the Oracle and Microsoft logo terms.

Person uses a generic stick figure drawn for Vizao under the project MIT license. Its registered ID is `architecture.person`.

Redis uses a generic red database cylinder drawn for Vizao under the project MIT license. Amazon ElastiCache has a separate catalog entry.

MySQL uses a generic blue relational database cylinder drawn for Vizao under the project MIT license, because the official dolphin artwork is subject to Oracle's conditional logo terms. Its registered ID is `technology.mysql`.

MongoDB uses a green document storage icon drawn for Vizao under the project MIT license. Its registered ID is `technology.mongodb`. The official leaf artwork remains subject to the [MongoDB trademark standards](https://www.mongodb.com/legal/trademark-usage-guidelines).

RabbitMQ uses a generic Lucide rabbit icon, recolored to `#FF6600`, because redistribution of the official logo was not confirmed. It is not the official RabbitMQ logo. The stable id remains `technology.rabbitmq`, so existing cards keep their stored dimensions, attachment coordinates, and style fields.

Redistribution for this use was not confirmed for the assets below. The catalog omits the official artwork for these entries pending applicable permission or an official asset with suitable terms.

| Asset | Policy reviewed |
| --- | --- |
| MySQL | [Oracle conditional use of logos](https://www.mysql.com/about/legal/trademark.html) |
| MongoDB | [MongoDB brand resources](https://www.mongodb.com/company/newsroom/brand-resources) |
| Redis | [Redis trademark policy](https://redis.io/legal/trademark-policy/) |
| Elasticsearch | [Elastic trademark policy](https://www.elastic.co/legal/trademarks) |
| Docker | [Docker trademark guidelines](https://www.docker.com/legal/trademark-guidelines/) |
| Nginx | [F5 trademark policy](https://www.f5.com/company/policies/trademarks) |
| Terraform | [HashiCorp graphic logo policy](https://www.hashicorp.com/en/trademark-policy) |
| GitHub Actions | [GitHub logo policy](https://docs.github.com/en/site-policy/other-site-policies/github-logo-policy) |
| Grafana | [Grafana Labs trademark policy](https://grafana.com/trademark-policy/) |
