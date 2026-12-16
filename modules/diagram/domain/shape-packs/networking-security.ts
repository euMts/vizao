import { iconShapes } from "../shape-definition";

export const networkingSecurity = {
  id: "networking-security", name: "Networking & Security",
  shapes: iconShapes("networking-security", {
    "architecture.firewall": {
      name: "Firewall", description: "Applies traffic rules at a network boundary.",
      asset: "networking-security/firewall.svg", tags: ["filter", "security", "ACL"],
    },
    "architecture.load-balancer": {
      name: "Load Balancer", description: "Distributes traffic across a pool of targets.",
      asset: "networking-security/load-balancer.svg", tags: ["traffic distribution", "health checks"],
    },
    "architecture.dns": {
      name: "DNS", description: "Resolves domain names to network addresses.",
      asset: "networking-security/dns.svg", tags: ["name resolution", "domain name system"],
    },
    "architecture.vpn": {
      name: "VPN", description: "Provides an encrypted tunnel between networks or clients.",
      asset: "networking-security/vpn.svg", tags: ["virtual private network", "tunnel", "encryption"],
    },
    "architecture.proxy": {
      name: "Proxy", description: "Forwards traffic on behalf of clients or upstream services.",
      asset: "networking-security/proxy.svg", tags: ["forward proxy", "reverse proxy", "intermediary"],
    },
  }),
};
