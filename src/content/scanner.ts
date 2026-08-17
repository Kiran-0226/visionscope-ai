export interface ScannedImage {
  id: number;
  src: string;
  alt: string;
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
  format: string;
}

export interface ScannedImage {
  id: number;
  src: string;
  alt: string;
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
  format: string;
}

export function scanImages(): ScannedImage[] {
  const images = Array.from(document.images);

  return images
    .filter((img) => {
      return (
        img.src &&
        img.naturalWidth > 0 &&
        img.naturalHeight > 0
      );
    })
    .map((img, index) => ({
      id: index + 1,
      src: img.currentSrc || img.src,
      alt: img.alt || "",
      width: img.width,
      height: img.height,
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      format: getImageFormat(img),
    }));
}

function getImageFormat(
  image: HTMLImageElement
): string {
  const src = image.currentSrc || image.src;

  if (src.startsWith("data:image/svg+xml")) {
    return "SVG";
  }

  if (src.startsWith("data:image/png")) {
    return "PNG";
  }

  if (src.startsWith("data:image/jpeg")) {
    return "JPEG";
  }

  if (src.startsWith("data:image/webp")) {
    return "WebP";
  }

  if (src.startsWith("data:image/avif")) {
    return "AVIF";
  }

  if (src.startsWith("blob:")) {
    return "Blob";
  }

  try {
    const pathname = new URL(src).pathname.toLowerCase();

    if (pathname.endsWith(".svg")) return "SVG";
    if (pathname.endsWith(".png")) return "PNG";

    if (
      pathname.endsWith(".jpg") ||
      pathname.endsWith(".jpeg")
    ) {
      return "JPEG";
    }

    if (pathname.endsWith(".webp")) return "WebP";
    if (pathname.endsWith(".avif")) return "AVIF";
  } catch {
    // Ignore invalid URLs.
  }

  return "Unknown";
}

export async function imageToDataURL(
  imageSrc: string
): Promise<string> {
  const images = Array.from(document.images);

  const image = images.find(
    (img) =>
      img.currentSrc === imageSrc ||
      img.src === imageSrc
  );

  if (!image) {
    throw new Error("Original image element not found.");
  }

  return convertImageToDataURL(image);
}

function convertImageToDataURL(
  image: HTMLImageElement
): Promise<string> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement("canvas");

    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;

    const context = canvas.getContext("2d");

    if (!context) {
      reject(new Error("Could not create canvas context."));
      return;
    }

    try {
      context.drawImage(image, 0, 0);

      const dataURL = canvas.toDataURL("image/png");

      resolve(dataURL);
    } catch (error) {
      reject(
        new Error(
          "Could not convert image. The image may block canvas access."
        )
      );
    }
  });
}