import Image from "next/image";
import { createContext, useContext } from "react";

export type ShapeAssetSources = Readonly<Record<string, string>>;
export const ShapeAssets = createContext<ShapeAssetSources>({});

export function ShapeAsset({ asset }: { asset: string }) {
  const sources = useContext(ShapeAssets);
  const src = sources[asset];
  if (!src) return null;
  return <Image src={src} alt="" fill unoptimized draggable={false} style={{ objectFit: "contain" }} />;
}
