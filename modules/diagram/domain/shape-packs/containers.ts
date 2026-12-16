import { box, containerTitleRatio, defaultShapeStyle, shape, type ShapeCapabilities } from "../shape-definition";

const minSize = { width: 160, height: 120 };
const containerCapabilities: ShapeCapabilities = {
  fill: true, border: true, text: true, verticalTextAlignment: false, resize: true, rotate: false,
  connect: true, contentSizing: false, container: true, minSize,
};
const titleBand = [[{ x: 0, y: containerTitleRatio }, { x: 1, y: containerTitleRatio }]];

function container(name: string, width: number, height: number, border: string, fill: string, details: {
  description: string; tags: readonly string[]; aliases?: readonly string[];
}) {
  return {
    ...shape(name, "containers", width, height, box, undefined, titleBand, {
      renderer: "container",
      capabilities: containerCapabilities,
      style: { ...defaultShapeStyle, fill, border, borderWidth: 1.5, fontSize: 13, verticalAlign: "center" },
    }),
    ...details,
    defaultLabel: name,
  };
}

export const containersPack = {
  id: "containers",
  name: "Containers",
  shapes: {
    "container.environment": container("Environment", 520, 360, "#1D5C96", "#eef3f8", {
      description: "Deployment environment such as development, staging, or production.",
      tags: ["environment", "stage", "boundary"],
      aliases: ["env", "stage"],
    }),
    "container.vpc": container("VPC", 440, 300, "#12395D", "#f4f8fb", {
      description: "Isolated virtual network for a set of resources.",
      tags: ["network", "cloud", "boundary"],
      aliases: ["virtual private cloud"],
    }),
    "container.subnet": container("Subnet", 320, 220, "#7DB0DE", "#f3f7fb", {
      description: "Address range inside a virtual network.",
      tags: ["network", "cidr", "boundary"],
      aliases: ["subnetwork"],
    }),
    "container.availability-zone": container("Availability zone", 380, 260, "#1D5C96", "#f7f5f1", {
      description: "Isolated location inside a cloud region.",
      tags: ["region", "fault domain", "boundary"],
      aliases: ["az", "zone"],
    }),
    "container.cluster": container("Cluster", 300, 200, "#12395D", "#f4f7f5", {
      description: "Group of hosts or orchestrated workloads.",
      tags: ["kubernetes", "compute", "boundary"],
      aliases: ["k8s"],
    }),
  },
};
