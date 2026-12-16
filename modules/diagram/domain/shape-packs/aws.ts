import { iconShapes } from "../shape-definition";

export const aws = {
  id: "aws", name: "Amazon Web Services (AWS)",
  shapes: iconShapes("aws", {
    "aws.ec2": {
      name: "Amazon EC2", description: "Virtual machines for scalable cloud compute.",
      asset: "aws/ec2.svg", tags: ["Elastic Compute Cloud", "virtual machines", "instances"],
      subcategory: "Compute",
    },
    "aws.lambda": {
      name: "AWS Lambda", description: "Runs functions on demand in response to events.",
      asset: "aws/lambda.svg", tags: ["serverless", "compute", "function", "FaaS"],
      subcategory: "Compute",
    },
    "aws.ecs": {
      name: "Amazon ECS", description: "Managed container orchestration service.",
      asset: "aws/ecs.svg", tags: ["containers", "Elastic Container Service", "tasks"],
      subcategory: "Compute",
    },
    "aws.eks": {
      name: "Amazon EKS", description: "Managed Kubernetes service.",
      asset: "aws/eks.svg", tags: ["containers", "Elastic Kubernetes Service", "K8s"],
      subcategory: "Compute",
    },
    "aws.fargate": {
      name: "AWS Fargate", description: "Serverless compute for Amazon ECS and Amazon EKS workloads.",
      asset: "aws/fargate.svg", tags: ["serverless", "containers", "compute"],
      subcategory: "Compute",
    },
    "aws.s3": {
      name: "Amazon S3", description: "Object storage for data, backups and static assets.",
      asset: "aws/s3.svg", tags: ["object storage", "cloud storage", "bucket"], aliases: ["S3", "Simple Storage Service"],
      subcategory: "Storage",
    },
    "aws.ebs": {
      name: "Amazon EBS", description: "Persistent block volumes for Amazon EC2.",
      asset: "aws/ebs.svg", tags: ["block storage", "volumes", "Elastic Block Store"],
      subcategory: "Storage",
    },
    "aws.efs": {
      name: "Amazon EFS", description: "Elastic shared file storage for Linux workloads.",
      asset: "aws/efs.svg", tags: ["file storage", "NFS", "Elastic File System"],
      subcategory: "Storage",
    },
    "aws.rds": {
      name: "Amazon RDS", description: "Managed relational database service.",
      asset: "aws/rds.svg", tags: ["relational database", "SQL", "Relational Database Service"],
      subcategory: "Database",
    },
    "aws.aurora": {
      name: "Amazon Aurora", description: "Managed PostgreSQL- and MySQL-compatible relational database.",
      asset: "aws/aurora.svg", tags: ["SQL", "relational database", "persistence"],
      subcategory: "Database",
    },
    "aws.dynamodb": {
      name: "Amazon DynamoDB", description: "Managed serverless key-value and document database.",
      asset: "aws/dynamodb.svg", tags: ["NoSQL", "key-value store", "serverless"],
      subcategory: "Database",
    },
    "aws.elasticache": {
      name: "Amazon ElastiCache", description: "Managed in-memory caches and data stores.",
      asset: "aws/elasticache.svg", tags: ["cache", "Valkey", "Redis", "Memcached"],
      subcategory: "Database",
    },
    "aws.vpc": {
      name: "Amazon VPC", description: "Logically isolated network for AWS resources.",
      asset: "aws/vpc.svg", tags: ["Virtual Private Cloud", "networking", "private network"],
      subcategory: "Networking & Content Delivery",
    },
    "aws.cloudfront": {
      name: "Amazon CloudFront", description: "Global content delivery network.",
      asset: "aws/cloudfront.svg", tags: ["CDN", "edge", "caching"],
      subcategory: "Networking & Content Delivery",
    },
    "aws.route-53": {
      name: "Amazon Route 53", description: "DNS, domain registration and health checks.",
      asset: "aws/route-53.svg", tags: ["DNS", "routing", "name resolution", "route53"],
      subcategory: "Networking & Content Delivery",
    },
    "aws.api-gateway": {
      name: "Amazon API Gateway", description: "Publishes and manages HTTP, REST and WebSocket APIs.",
      asset: "aws/api-gateway.svg", tags: ["API", "ingress", "endpoints"],
      subcategory: "Networking & Content Delivery",
    },
    "aws.elb": {
      name: "Elastic Load Balancing", description: "Distributes network or application traffic across targets.",
      asset: "aws/elb.svg", tags: ["ELB", "ALB", "NLB", "load balancer"],
      subcategory: "Networking & Content Delivery",
    },
    "aws.sqs": {
      name: "Amazon SQS", description: "Managed queues for asynchronous messages.",
      asset: "aws/sqs.svg", tags: ["Simple Queue Service", "messaging", "queue"],
      subcategory: "Application Integration",
    },
    "aws.sns": {
      name: "Amazon SNS", description: "Managed publish/subscribe notifications and fan-out.",
      asset: "aws/sns.svg", tags: ["Simple Notification Service", "messaging", "pub/sub"],
      subcategory: "Application Integration",
    },
    "aws.eventbridge": {
      name: "Amazon EventBridge", description: "Routes events from applications and AWS services.",
      asset: "aws/eventbridge.svg", tags: ["event bus", "integration", "event-driven"],
      subcategory: "Application Integration",
    },
    "aws.step-functions": {
      name: "AWS Step Functions", description: "Orchestrates workflows as state machines.",
      asset: "aws/step-functions.svg", tags: ["workflow", "state machine", "orchestration"],
      subcategory: "Application Integration",
    },
    "aws.iam": {
      name: "AWS IAM", description: "Manages access to AWS services through identities and policies.",
      asset: "aws/iam.svg", tags: ["Identity and Access Management", "roles", "permissions"],
      subcategory: "Security & Identity",
    },
    "aws.secrets-manager": {
      name: "AWS Secrets Manager", description: "Stores, retrieves and rotates application secrets.",
      asset: "aws/secrets-manager.svg", tags: ["credentials", "passwords", "secrets", "rotation"],
      subcategory: "Security & Identity",
    },
    "aws.waf": {
      name: "AWS WAF", description: "Filters HTTP traffic to protect web applications.",
      asset: "aws/waf.svg", tags: ["web application firewall", "security", "HTTP filtering"],
      subcategory: "Security & Identity",
    },
    "aws.kms": {
      name: "AWS KMS", description: "Creates and manages cryptographic keys.",
      asset: "aws/kms.svg", tags: ["Key Management Service", "encryption", "keys"],
      subcategory: "Security & Identity",
    },
    "aws.cloudwatch": {
      name: "Amazon CloudWatch", description: "Collects operational metrics and logs and evaluates alarms.",
      asset: "aws/cloudwatch.svg", tags: ["monitoring", "logs", "metrics", "alarms"],
      subcategory: "Management & Observability",
    },
    "aws.cloudtrail": {
      name: "AWS CloudTrail", description: "Records AWS account activity and API events for audit.",
      asset: "aws/cloudtrail.svg", tags: ["audit", "governance", "API logs"],
      subcategory: "Management & Observability",
    },
  }, "AWS"),
};
