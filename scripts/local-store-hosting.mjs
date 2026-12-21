import { createServer as httpServer, request as forward } from "node:http";
import { createServer as httpsServer } from "node:https";
import { createHash, X509Certificate } from "node:crypto";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile, chmod } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

const domain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+localhost$/;
const marketDomains = new Set(["in", "us", "gb", "de", "fr", "nl", "ae", "ca", "sg", "au"].map(country => `${country}.pikaanghana.localhost`));
const storefrontPaths = /^\/(?:shop|product|collections|pages|shipping-returns|privacy|terms)(?:\/|$)/;
const previewApi = /^\/api\/v1\/(?:products(?:\/[a-z0-9_-]+)?|search\/suggestions|catalog\/products\/[a-z0-9_-]+\/reviews|storefront\/(?:analytics|config|theme|local-markets|local-price-book|search-rules|promotions|pages\/[a-z0-9_-]+|translations\/(?:product|collection|page)\/[a-z0-9_-]+\/[a-z]+))$/i;
const fixtureAssets = /^\/(?:@(?:id|vite|react-refresh)\b|src\/|assets\/|images\/|icons\/|fonts\/|uploads\/|(?:node_modules\/\.vite|\.staging-vite-cache)\/|favicon\.|site\.webmanifest$|robots\.txt$)/;
const sharedModule = /^\/commerce-api\/src\/(?:[a-z0-9-]+-contract|delivery-policy|locale-presentation|catalog-search-rules)\.ts$/;
const fixtureDependencies = fileURLToPath(new URL("../node_modules/", import.meta.url));
const loopback = "127.0.0.1";
const ports = (value, name) => {
  if (!Number.isInteger(value) || value < 0 || value > 65535) throw new Error(`Invalid ${name} port.`);
  return value;
};

async function listen(server, port) {
  server.listen(port, loopback);
  await once(server, "listening");
  return server.address().port;
}
async function certificate(directory, hosts, days) {
  const location = name => join(directory, name);
  const caKey = location("ca.key"), ca = location("ca.pem");
  const key = location("store.key"), request = location("store.csr"), cert = location("store.pem");
  const ext = location("store.conf");
  await writeFile(ext, [
    "[store]", "basicConstraints=critical,CA:FALSE", "keyUsage=critical,digitalSignature,keyEncipherment",
    "extendedKeyUsage=serverAuth", "subjectAltName=" + hosts.map(host => "DNS:" + host).join(","),
  ].join("\n"), { mode: 0o600 });
  const openssl = args => execFileSync("openssl", args, { stdio: "ignore", timeout: 15000 });
  openssl(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", String(days + 1),
    "-subj", "/CN=Pikaanghana local fixture CA", "-keyout", caKey, "-out", ca]);
  openssl(["req", "-new", "-newkey", "rsa:2048", "-nodes", "-sha256", "-subj", "/CN=" + hosts[0], "-keyout", key, "-out", request]);
  openssl(["x509", "-req", "-in", request, "-CA", ca, "-CAkey", caKey, "-CAcreateserial", "-sha256",
    "-days", String(days), "-extfile", ext, "-extensions", "store", "-out", cert]);
  await Promise.all([chmod(key, 0o600), rm(caKey)]);
  const [certificate, privateKey, authority] = await Promise.all([readFile(cert), readFile(key), readFile(ca)]);
  return { cert: certificate, key: privateKey, ca: authority, caFile: ca };
}

function requestPath(url) {
  return typeof url === "string" && url.startsWith("/") && !url.startsWith("//") && !url.includes("\\") ? url : undefined;
}

export async function startLocalStoreHosting({
  source, primary = "store.pikaanghana.localhost", aliases = ["www.pikaanghana.localhost"], markets = [], httpPort = 0, httpsPort = 0, days = 7,
}) {
  if (process.env.NODE_ENV === "production") throw new Error("Use this runner with local test data.");
  const upstream = new URL(source);
  if (upstream.protocol !== "http:" || upstream.hostname !== loopback || upstream.username || upstream.password || upstream.pathname !== "/" ||
      upstream.search || upstream.hash || !upstream.port) throw new Error("Use a loopback HTTP storefront with an explicit port.");
  if (!Array.isArray(aliases) || aliases.length > 8 || !Number.isInteger(days) || days < 1 || days > 30) throw new Error("Invalid local hosting configuration.");
  if (!Array.isArray(markets) || markets.length > marketDomains.size || markets.some(host => !marketDomains.has(host)))
    throw new Error("Use a supported country preview hostname such as gb.pikaanghana.localhost.");
  const hosts = [primary, ...aliases, ...markets];
  if (new Set(hosts).size !== hosts.length || hosts.some(host => typeof host !== "string" || host.length > 100 || !domain.test(host)))
    throw new Error("Use distinct explicit .localhost fixture names for the primary domain and aliases.");
  ports(httpPort, "HTTP"); ports(httpsPort, "HTTPS");
  const temporary = await mkdtemp(join(tmpdir(), "pikaanghana-local-tls-"));
  let tlsServer, plainServer, securePort;
  const close = async () => {
    await Promise.all([tlsServer, plainServer].filter(Boolean).map(server => new Promise(resolve => {
      server.close(() => resolve()); server.closeAllConnections();
    })));
    await rm(temporary, { force: true, recursive: true });
  };
  try {
    const material = await certificate(temporary, hosts, days);
    const sni = name => hosts.includes(name);
    tlsServer = httpsServer({ key: material.key, cert: material.cert, minVersion: "TLSv1.2" }, (req, res) => serve(req, res, true));
    plainServer = httpServer((req, res) => serve(req, res, false));
    securePort = await listen(tlsServer, httpsPort);
    const insecurePort = await listen(plainServer, httpPort);
    function serve(req, res, secure) {
      const host = /^([a-z0-9.-]+)(?::[0-9]{1,5})?$/.exec(req.headers.host ?? "")?.[1];
      const path = requestPath(req.url);
      if (!host || !sni(host) || !path || (secure && req.socket.servername !== host)) {
        res.writeHead(421, { "Cache-Control": "no-store" }).end("Unknown local storefront address");
        return;
      }
      const isMarket = markets.includes(host);
      const pathname = new URL(path, upstream).pathname;
      if (pathname !== path.split("?", 1)[0]) {
        res.writeHead(400, { "Cache-Control": "no-store" }).end("Invalid local storefront path");
        return;
      }
      const publicNavigation = req.method === "GET" || req.method === "HEAD";
      const primaryLocation = `https://${primary}:${securePort}${path}`;
      const dependencyAsset = pathname.startsWith(`/@fs${fixtureDependencies}`) && /\.(?:js|mjs|css)$/.test(pathname);
      if (!secure || (!isMarket && host !== primary)) {
        // Only public navigation can cross the fixture domain boundary.
        if (!publicNavigation || /^\/(api|webhooks|uploads)(?:\/|$)/.test(pathname)) {
          res.writeHead(421, { "Cache-Control": "no-store" }).end("Open the primary HTTPS storefront");
          return;
        }
        const location = isMarket ? `https://${host}:${securePort}${path}` : primaryLocation;
        res.writeHead(308, { Location: location, "Cache-Control": "no-store" }).end();
        return;
      }
      if (isMarket && (!publicNavigation || pathname !== "/" && !storefrontPaths.test(pathname) && !previewApi.test(pathname) &&
          !fixtureAssets.test(pathname) && !sharedModule.test(pathname) && !dependencyAsset)) {
        if (publicNavigation && /^\/(?:checkout|cart|account|login|track)(?:\/|$)/.test(pathname)) {
          res.writeHead(303, { Location: primaryLocation, "Cache-Control": "no-store" }).end();
        } else res.writeHead(404, { "Cache-Control": "no-store" }).end("Unavailable in the country preview");
        return;
      }
      const headers = { ...req.headers, host: upstream.host };
      for (const name of Object.keys(headers)) {
        if (name.startsWith("x-forwarded-") || ["forwarded", "connection", "proxy-connection", "upgrade", "keep-alive", "te", "transfer-encoding", "trailer"].includes(name))
          delete headers[name];
      }
      delete headers["x-pikaanghana-market-preview"];
      if (isMarket) {
        delete headers.authorization;
        delete headers.cookie;
        headers["x-pikaanghana-market-preview"] = host.split(".", 1)[0].toUpperCase();
      }
      const destination = forward(upstream, { method: req.method, path, headers, timeout: 15000 }, response => {
        const outgoing = { ...response.headers };
        delete outgoing["strict-transport-security"];
        if (isMarket) {
          delete outgoing["set-cookie"];
          outgoing["x-robots-tag"] = "noindex, nofollow";
        }
        res.writeHead(response.statusCode ?? 502, outgoing);
        response.pipe(res);
      });
      destination.on("timeout", () => destination.destroy());
      destination.on("error", () => { if (!res.headersSent) res.writeHead(502).end("Local storefront is unavailable"); else res.destroy(); });
      req.on("aborted", () => destination.destroy());
      req.pipe(destination);
    }
    const certificateInfo = new X509Certificate(material.cert);
    const publicKey = certificateInfo.publicKey.export({ type: "spki", format: "der" });
    return { close, primary, aliases, markets, securePort, insecurePort, ca: material.ca, caFile: material.caFile,
      certificateValidUntil: certificateInfo.validToDate.toISOString(),
      certificateKeyFingerprint: createHash("sha256").update(publicKey).digest("base64"),
      caFingerprint: createHash("sha256").update(material.ca).digest("hex") };
  } catch (error) {
    await close();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let hosting;
  try {
    const source = process.argv[2] ?? "http://127.0.0.1:5190";
    hosting = await startLocalStoreHosting({ source,
      ...(process.env.LOCAL_STORE_PRIMARY && { primary: process.env.LOCAL_STORE_PRIMARY }),
      ...(process.env.LOCAL_STORE_ALIASES && { aliases: process.env.LOCAL_STORE_ALIASES.split(",").map(item => item.trim()) }),
      ...(process.env.LOCAL_STORE_MARKETS && { markets: process.env.LOCAL_STORE_MARKETS.split(",").map(item => item.trim()) }),
      httpPort: Number(process.env.LOCAL_STORE_HTTP_PORT ?? 0), httpsPort: Number(process.env.LOCAL_STORE_HTTPS_PORT ?? 0) });
    console.log(`Primary: https://${hosting.primary}:${hosting.securePort}`);
    for (const market of hosting.markets) console.log(`Country preview: https://${market}:${hosting.securePort}`);
    console.log(`HTTP redirect port: ${hosting.insecurePort}`);
    console.log(`Temporary CA file: ${hosting.caFile}`);
    console.log(`Certificate expires: ${hosting.certificateValidUntil}`);
    console.log(`CA file SHA-256: ${hosting.caFingerprint}`);
    // Trust this private CA only for a local request. No global trust or DNS changes.
    for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void hosting.close().catch(() => { process.exitCode = 1; }));
  } catch (error) {
    console.error(error.message);
    await hosting?.close();
    process.exitCode = 1;
  }
}
