import { iconShapes } from "../shape-definition";

export const infrastructureDevops = {
  id: "infrastructure-devops", name: "Infrastructure & DevOps",
  shapes: iconShapes("infrastructure-devops", {
    "technology.kubernetes": {
      name: "Kubernetes", description: "Platform for scheduling and orchestrating container workloads.",
      asset: "infrastructure-devops/kubernetes.svg", tags: ["orchestration", "k8s", "cluster", "containers"],
    },
    "technology.jenkins": {
      name: "Jenkins", description: "Automation server for building and deploying software.",
      asset: "infrastructure-devops/jenkins.svg", tags: ["CI/CD", "pipelines", "build"],
    },
  }),
};
