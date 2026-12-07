"use client";

import { useEffect, useState } from "react";
import api from "@/lib/api";
import type { Product } from "@/lib/sales";

/**
 * La foto de un producto.
 *
 * Se achica en el celular antes de subirla: el lado mayor a 640 px y en JPEG
 * (Safari no sabe escribir WebP desde un canvas). Queda en unos 60-80 KB y se
 * guarda en la base (`product_photos`), así entra en los backups.
 *
 * Bajarla pide el token, y un `<img src>` no lo manda: se trae con la API y se
 * muestra desde un `blob:`. La URL lleva `?v=<photo_rev>`, así una foto nueva
 * es otra dirección y la vieja queda en caché (en memoria y en el navegador).
 */

const MAX_SIDE = 640;

async function decode(file: Blob): Promise<CanvasImageSource & { width: number; height: number }> {
  if (typeof createImageBitmap === "function") {
    try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { /* sigue */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** La foto achicada, lista para subir. Falla si no es una imagen que el navegador lea. */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const img = await decode(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  // Un PNG transparente queda sobre blanco, no sobre negro.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error("No se pudo leer la foto"))), "image/jpeg", 0.82));
}

export async function uploadPhoto(productId: number, photo: Blob): Promise<Product> {
  const form = new FormData();
  form.append("file", photo, "foto.jpg");
  const { data } = await api.put<Product>(`/products/${productId}/photo`, form);
  return data;
}

export async function removePhoto(productId: number): Promise<Product> {
  const { data } = await api.delete<Product>(`/products/${productId}/photo`);
  return data;
}

const cache = new Map<string, Promise<string>>();

/** La dirección `blob:` de la foto, o null si no tiene (o mientras llega). */
export function usePhotoUrl(product: Pick<Product, "id" | "photo_rev"> | null | undefined): string | null {
  const key = product?.photo_rev ? `${product.id}:${product.photo_rev}` : null;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!key || !product) { setUrl(null); return; }
    let alive = true;
    let pending = cache.get(key);
    if (!pending) {
      pending = api.get<Blob>(`/products/${product.id}/photo`, { params: { v: product.photo_rev }, responseType: "blob" })
        .then(r => URL.createObjectURL(r.data));
      // Un error no se guarda: la próxima vez se reintenta.
      pending.catch(() => cache.delete(key!));
      cache.set(key, pending);
    }
    pending.then(u => { if (alive) setUrl(u); }, () => { if (alive) setUrl(null); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return key ? url : null;
}
