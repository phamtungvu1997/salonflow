import { createHash } from "node:crypto";
import { deflateSync as zlibDeflate } from "node:zlib";

import { formatEuroCents } from "@/lib/loyalty-format";
import { WALLET_SANDBOX_STATUS } from "@/shared/mobile-contracts";

import { readWalletEnv, type WalletEnv } from "./status";

export type StripRenderer = "resvg" | "png-fallback";

export type LoyaltyPassModel = {
  serialNumber: string;
  authenticationToken: string;
  publicToken: string;
  salonName: string;
  customerName: string;
  currentStamps: number;
  stampsRequired: number;
  rewardAvailable: boolean;
  rewardAmountCents: number;
  webServiceURL: string;
  passTypeIdentifier: string;
  teamIdentifier: string;
};

type ResvgCtor = new (
  svg: string,
  options: { fitTo: { mode: "width"; value: number } },
) => { render: () => { asPng: () => Uint8Array } };

let stripRenderer: StripRenderer = "png-fallback";
let stripRendererError = "not-attempted";

export function stripRendererReport(): { renderer: StripRenderer; error: string } {
  return { renderer: stripRenderer, error: stripRendererError };
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (let index = 0; index < data.length; index += 1) {
    crc ^= data[index] ?? 0;
    for (let bit = 0; bit < 8; bit += 1) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

export function stampStripPng(
  width: number,
  height: number,
  filled: number,
  required: number,
  rewardAvailable: boolean,
): Buffer {
  const paper = [0xfa, 0xf8, 0xf5];
  const ink = [0x18, 0x15, 0x12];
  const gold = [0xd4, 0xaf, 0x6a];
  const count = Math.max(1, Math.min(required, 8));
  const radius = Math.max(8, Math.floor(height * 0.22));
  const radiusSq = radius * radius;
  const innerSq = Math.max(1, radius - 4) ** 2;
  const gap = Math.floor(width / (count + 1));
  const cy = Math.floor(height / 2);
  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * rowSize;
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      let color = paper;
      for (let index = 0; index < count; index += 1) {
        const dx = x - gap * (index + 1);
        const dy = y - cy;
        const dist = dx * dx + dy * dy;
        if (dist > radiusSq) continue;
        const earned = rewardAvailable || index < filled;
        if (earned || dist >= innerSq) color = earned ? gold : ink;
      }
      const offset = row + 1 + x * 3;
      raw[offset] = color[0] ?? 0;
      raw[offset + 1] = color[1] ?? 0;
      raw[offset + 2] = color[2] ?? 0;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlibDeflate(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function stripSvg(width: number, height: number, filled: number, required: number, rewardAvailable: boolean): string {
  const count = Math.max(1, Math.min(required, 8));
  const radius = Math.floor(height * 0.22);
  const gap = Math.floor(width / (count + 1));
  const circles = Array.from({ length: count }, (_, index) => {
    const earned = rewardAvailable || index < filled;
    const fill = earned ? "#D4AF6A" : "#FAF8F5";
    return `<circle cx="${gap * (index + 1)}" cy="${Math.floor(height / 2)}" r="${radius}" fill="${fill}" stroke="#181512" stroke-width="4"/>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#FAF8F5"/>${circles}</svg>`;
}

async function renderStrip(
  width: number,
  height: number,
  filled: number,
  required: number,
  rewardAvailable: boolean,
): Promise<Buffer> {
  try {
    const specifier = "@" + "resvg/resvg-js";
    const load = new Function("specifier", "return import(specifier)") as (name: string) => Promise<{ Resvg: ResvgCtor }>;
    const mod = await load(specifier);
    const png = Buffer.from(
      new mod.Resvg(stripSvg(width, height, filled, required, rewardAvailable), {
        fitTo: { mode: "width", value: width },
      })
        .render()
        .asPng(),
    );
    if (png.length < 32 || png[0] !== 137) throw new Error("resvg-empty");
    stripRenderer = "resvg";
    stripRendererError = "";
    return png;
  } catch (error) {
    stripRenderer = "png-fallback";
    stripRendererError = error instanceof Error ? error.message : "resvg-unavailable";
    return stampStripPng(width, height, filled, required, rewardAvailable);
  }
}

export function storeZip(files: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name);
    const crc = crc32(file.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(file.data.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(file.data.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, file.data);
    centrals.push(central, name);
    offset += local.length + name.length + file.data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

function passDocument(model: LoyaltyPassModel): Buffer {
  const bonus = model.rewardAvailable
    ? `${formatEuroCents(model.rewardAmountCents)} Treue-Bonus`
    : `${model.currentStamps}/${model.stampsRequired} Stempel`;
  const document = {
    formatVersion: 1,
    passTypeIdentifier: model.passTypeIdentifier,
    serialNumber: model.serialNumber,
    teamIdentifier: model.teamIdentifier,
    organizationName: model.salonName,
    description: "Treuekarte",
    logoText: model.salonName,
    foregroundColor: "rgb(24,21,18)",
    backgroundColor: "rgb(250,248,245)",
    labelColor: "rgb(110,103,95)",
    authenticationToken: model.authenticationToken,
    webServiceURL: model.webServiceURL,
    barcodes: [
      {
        format: "PKBarcodeFormatQR",
        message: `salonflow:pass:${model.publicToken}`,
        messageEncoding: "iso-8859-1",
      },
    ],
    storeCard: {
      headerFields: [{ key: "guest", label: "Kundin", value: model.customerName }],
      secondaryFields: [{ key: "bonus", label: "Treue-Bonus", value: bonus }],
      backFields: [
        {
          key: "payment",
          label: "Preis",
          value: "Geschätzter Preis · Zahlung vor Ort im Studio",
        },
      ],
    },
  };
  return Buffer.from(JSON.stringify(document));
}

const SANDBOX_SIGNATURE = Buffer.from(
  "SANDBOX-PKPASS-SIGNATURE\nWallet-Zertifikate im Sandbox-Modus\nNot an Apple PKCS7 signature.\n",
);

async function tryPasskit(files: Record<string, Buffer>, env: WalletEnv): Promise<Buffer | null> {
  if (!env.applePassCertPem || !env.applePassKeyPem || !env.appleWwdrPem) return null;
  try {
    const specifier = "passkit-" + "generator";
    const load = new Function("specifier", "return import(specifier)") as (name: string) => Promise<{
      PKPass: new (
        buffers: Record<string, Buffer>,
        certificates: { wwdr: Buffer; signerCert: Buffer; signerKey: Buffer },
      ) => { getAsBuffer: () => Buffer };
    }>;
    const { PKPass } = await load(specifier);
    const pass = new PKPass(files, {
      wwdr: Buffer.from(env.appleWwdrPem),
      signerCert: Buffer.from(env.applePassCertPem),
      signerKey: Buffer.from(env.applePassKeyPem),
    });
    return pass.getAsBuffer();
  } catch (error) {
    console.info(WALLET_SANDBOX_STATUS, error instanceof Error ? error.message : "passkit");
    return null;
  }
}

export async function buildLoyaltyPkpass(
  model: LoyaltyPassModel,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ bytes: Buffer; sandbox: boolean; status: string | null; renderer: StripRenderer }> {
  const config = readWalletEnv(env);
  const filled = model.currentStamps;
  const [strip2, strip3, icon] = await Promise.all([
    renderStrip(750, 288, filled, model.stampsRequired, model.rewardAvailable),
    renderStrip(1125, 432, filled, model.stampsRequired, model.rewardAvailable),
    renderStrip(87, 87, filled, model.stampsRequired, model.rewardAvailable),
  ]);
  const passJson = passDocument(model);
  const files: Record<string, Buffer> = {
    "pass.json": passJson,
    "icon.png": stampStripPng(29, 29, filled, model.stampsRequired, model.rewardAvailable),
    "icon@2x.png": stampStripPng(58, 58, filled, model.stampsRequired, model.rewardAvailable),
    "icon@3x.png": icon,
    "logo.png": stampStripPng(160, 50, filled, model.stampsRequired, model.rewardAvailable),
    "strip@2x.png": strip2,
    "strip@3x.png": strip3,
  };
  const signed = await tryPasskit(files, config);
  if (signed) {
    return { bytes: signed, sandbox: false, status: null, renderer: stripRenderer };
  }
  const named = Object.entries(files).map(([name, data]) => ({ name, data }));
  const manifest: Record<string, string> = {};
  for (const file of named) {
    manifest[file.name] = createHash("sha1").update(file.data).digest("hex");
  }
  named.push({ name: "manifest.json", data: Buffer.from(JSON.stringify(manifest)) });
  named.push({ name: "signature", data: SANDBOX_SIGNATURE });
  return {
    bytes: storeZip(named),
    sandbox: true,
    status: WALLET_SANDBOX_STATUS,
    renderer: stripRenderer,
  };
}
