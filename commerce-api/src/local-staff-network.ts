import { BlockList, isIP } from "node:net";
import { z } from "zod";

const normalizePeer = (value: string) => /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(value)?.[1] ?? value;
function cidrParts(value: string) {
  const match = /^([0-9a-fA-F:.]+)(?:\/(0|[1-9]\d{0,2}))?$/.exec(value);
  if (!match) return null;
  const address = match[1]!;
  const family = isIP(address);
  const prefix = match[2] === undefined ? family === 4 ? 32 : 128 : Number(match[2]);
  if (!family || prefix < 1 || prefix > (family === 4 ? 32 : 128) || normalizePeer(address) !== address) return null;
  return { address, prefix, family: family === 4 ? "ipv4" as const : "ipv6" as const };
}

export const staffCidrs = z.array(z.string().trim().toLowerCase().max(50).refine(value => cidrParts(value) !== null,
  "Use an explicit IPv4 or IPv6 address or CIDR with a nonzero prefix.")).max(12)
  .refine(entries => new Set(entries).size === entries.length, "Use each source network once.");

export function staffPeerAllowed(ranges: unknown, peer?: string) {
  if (ranges === null || ranges === undefined) return true;
  const valid = staffCidrs.safeParse(ranges);
  if (!valid.success) return false;
  if (!valid.data.length) return true;
  if (!peer) return false;
  const source = normalizePeer(peer);
  const family = isIP(source);
  if (!family) return false;
  const list = new BlockList();
  for (const range of valid.data) {
    const { address, prefix, family: type } = cidrParts(range)!;
    list.addSubnet(address, prefix, type);
  }
  return list.check(source, family === 4 ? "ipv4" : "ipv6");
}
