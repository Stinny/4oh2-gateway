import { promises as dns } from "dns";

// Private, loopback, link-local, and metadata IP ranges to block
const BLOCKED_CIDRS_V4: Array<[number, number, number]> = [
  // [base_as_uint32, prefix_length, mask]
  [0x7f000000, 8,  0xff000000], // 127.0.0.0/8  loopback
  [0x0a000000, 8,  0xff000000], // 10.0.0.0/8   private
  [0xac100000, 12, 0xfff00000], // 172.16.0.0/12 private
  [0xc0a80000, 16, 0xffff0000], // 192.168.0.0/16 private
  [0xa9fe0000, 16, 0xffff0000], // 169.254.0.0/16 link-local / metadata
  [0x00000000, 8,  0xff000000], // 0.0.0.0/8    "this" network
  [0xe0000000, 4,  0xf0000000], // 224.0.0.0/4  multicast
  [0xf0000000, 4,  0xf0000000], // 240.0.0.0/4  reserved
];

function ipv4ToUint32(ip: string): number {
  const parts = ip.split(".").map(Number);
  return (
    ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0
  );
}

function isBlockedIPv4(ip: string): boolean {
  const n = ipv4ToUint32(ip);
  return BLOCKED_CIDRS_V4.some(([base, , mask]) => (n & mask) === (base & mask));
}

const BLOCKED_IPV6_PREFIXES = [
  "::1",        // loopback
  "fc",         // unique local fc00::/7
  "fd",         // unique local
  "fe80",       // link-local fe80::/10
];

function isBlockedIPv6(ip: string): boolean {
  const lower = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (lower === "::1") return true;
  return BLOCKED_IPV6_PREFIXES.some((p) => lower.startsWith(p));
}

export class SSRFError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SSRFError";
  }
}

export async function assertSafeUrl(rawUrl: string): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SSRFError(`Invalid URL: ${rawUrl}`);
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new SSRFError(`Disallowed protocol: ${parsed.protocol}`);
  }

  const hostname = parsed.hostname;

  // Reject bare IP addresses outright (they skip DNS and hit private ranges)
  // by checking after resolution — but also check the literal first
  const ipv4Literal = /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname);
  const ipv6Literal = hostname.startsWith("[") || hostname.includes(":");

  if (ipv4Literal) {
    if (isBlockedIPv4(hostname)) {
      throw new SSRFError(`Blocked IPv4 address: ${hostname}`);
    }
    return; // literal IP passed the allow-list check
  }

  if (ipv6Literal) {
    if (isBlockedIPv6(hostname)) {
      throw new SSRFError(`Blocked IPv6 address: ${hostname}`);
    }
    return;
  }

  // DNS resolution check — resolve all A/AAAA records and block any private address
  let addresses: string[];
  try {
    const records = await dns.lookup(hostname, { all: true });
    addresses = records.map((r) => r.address);
  } catch {
    throw new SSRFError(`DNS resolution failed for: ${hostname}`);
  }

  for (const addr of addresses) {
    const isV6 = addr.includes(":");
    if (isV6 ? isBlockedIPv6(addr) : isBlockedIPv4(addr)) {
      throw new SSRFError(
        `Origin hostname ${hostname} resolves to blocked address: ${addr}`
      );
    }
  }
}
