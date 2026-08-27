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

/*
 * ---------------------------------------------------------
 * CONFIGURATION
 * ---------------------------------------------------------
 */

const MIN_WIDTH = 32;
const MIN_HEIGHT = 32;

const LAZY_IMAGE_ATTRIBUTES = [
  "data-src",
  "data-original",
  "data-original-src",
  "data-lazy-src",
  "data-lazy",
  "data-url",
  "data-image-url",
  "data-iurl",
  "data-image",
  "data-filename",
];

/*
 * ---------------------------------------------------------
 * SCAN IMAGES
 * ---------------------------------------------------------
 *
 * Finds normal images, responsive images, lazy-loaded
 * images, blob URLs and local file:// images.
 */
export function scanImages(): ScannedImage[] {
  const imageElements = Array.from(
    document.querySelectorAll<HTMLImageElement>("img")
  );

  const results: ScannedImage[] = [];
  const seenSources = new Set<string>();

  for (const image of imageElements) {
    const source = getBestImageSource(image);

    if (!source) {
      continue;
    }

    if (!isUsableImageURL(source)) {
      continue;
    }

    if (isPlaceholderImage(image, source)) {
      continue;
    }

    const normalizedSource =
      normalizeImageSource(source);

    if (seenSources.has(normalizedSource)) {
      continue;
    }

    seenSources.add(normalizedSource);

    const rect =
      image.getBoundingClientRect();

    const displayWidth =
      Math.round(
        rect.width ||
          image.width ||
          image.naturalWidth ||
          0
      );

    const displayHeight =
      Math.round(
        rect.height ||
          image.height ||
          image.naturalHeight ||
          0
      );

    const naturalWidth =
      image.naturalWidth || 0;

    const naturalHeight =
      image.naturalHeight || 0;

    /*
     * Ignore tiny images.
     */
    if (
      naturalWidth > 0 &&
      naturalHeight > 0 &&
      (
        naturalWidth < MIN_WIDTH ||
        naturalHeight < MIN_HEIGHT
      )
    ) {
      continue;
    }

    /*
     * If natural dimensions are unavailable,
     * use displayed dimensions.
     */
    if (
      naturalWidth === 0 ||
      naturalHeight === 0
    ) {
      if (
        displayWidth < MIN_WIDTH ||
        displayHeight < MIN_HEIGHT
      ) {
        /*
         * Allow local-file images even if the browser
         * does not expose natural dimensions.
         */
        if (!source.startsWith("file:")) {
          continue;
        }
      }
    }

    /*
     * Ignore completely hidden images.
     */
    const style =
      window.getComputedStyle(image);

    if (
      style.display === "none" ||
      style.visibility === "hidden"
    ) {
      continue;
    }

    /*
     * Do not reject opacity 0 automatically.
     *
     * Some websites preload images with opacity:0
     * before displaying them.
     */

    /*
     * Add image.
     */
    results.push({
      id: results.length + 1,

      src: source,

      alt:
        image.alt ||
        getImageAltFromAttributes(image),

      width: displayWidth,

      height: displayHeight,

      naturalWidth,

      naturalHeight,

      format:
        getImageFormat(source),
    });
  }

  console.log(
    `VisionScope AI found ${results.length} usable images.`
  );

  return results;
}

/*
 * ---------------------------------------------------------
 * GET BEST IMAGE SOURCE
 * ---------------------------------------------------------
 */
function getBestImageSource(
  image: HTMLImageElement
): string {

  /*
   * 1. currentSrc
   */
  if (
    image.currentSrc &&
    !isTinyPlaceholderURL(
      image.currentSrc
    )
  ) {
    return image.currentSrc;
  }

  /*
   * 2. src
   */
  if (
    image.src &&
    !isTinyPlaceholderURL(
      image.src
    )
  ) {
    return image.src;
  }

  /*
   * 3. srcset
   */
  const srcsetSource =
    getBestSrcsetSource(image);

  if (srcsetSource) {
    return resolveImageURL(
      srcsetSource
    );
  }

  /*
   * 4. Lazy attributes
   */
  const lazySource =
    getLazyImageSource(image);

  if (lazySource) {
    return resolveImageURL(
      lazySource
    );
  }

  return "";
}

/*
 * ---------------------------------------------------------
 * SRCSET
 * ---------------------------------------------------------
 */
function getBestSrcsetSource(
  image: HTMLImageElement
): string {

  const srcset =
    image.getAttribute("srcset");

  if (!srcset) {
    return "";
  }

  const candidates = srcset
    .split(",")
    .map((entry) => {

      const parts =
        entry
          .trim()
          .split(/\s+/);

      const url =
        parts[0];

      const descriptor =
        parts[1] || "";

      let size = 1;

      /*
       * Example:
       * image.jpg 2x
       */
      if (
        descriptor.endsWith("x")
      ) {
        const multiplier =
          parseFloat(
            descriptor
          );

        if (
          Number.isFinite(
            multiplier
          )
        ) {
          size = multiplier;
        }
      }

      /*
       * Example:
       * image.jpg 800w
       */
      if (
        descriptor.endsWith("w")
      ) {
        const width =
          parseFloat(
            descriptor
          );

        if (
          Number.isFinite(width)
        ) {
          size = width;
        }
      }

      return {
        url,
        size,
      };
    })
    .filter(
      (candidate) =>
        !!candidate.url &&
        isUsableImageURL(
          candidate.url
        )
    )
    .sort(
      (a, b) =>
        b.size - a.size
    );

  return (
    candidates[0]?.url ||
    ""
  );
}

/*
 * ---------------------------------------------------------
 * LAZY IMAGE SOURCE
 * ---------------------------------------------------------
 */
function getLazyImageSource(
  image: HTMLImageElement
): string {

  for (
    const attribute of
    LAZY_IMAGE_ATTRIBUTES
  ) {

    const value =
      image.getAttribute(
        attribute
      );

    if (
      value &&
      isUsableImageURL(value)
    ) {
      return value;
    }
  }

  return "";
}

/*
 * ---------------------------------------------------------
 * PLACEHOLDER DETECTION
 * ---------------------------------------------------------
 */
function isPlaceholderImage(
  image: HTMLImageElement,
  source: string
): boolean {

  /*
   * A local PC image should never be rejected
   * just because Chrome does not expose natural
   * dimensions in the normal way.
   */
  if (
    source.startsWith("file:")
  ) {
    return false;
  }

  /*
   * No dimensions.
   */
  if (
    image.naturalWidth === 0 ||
    image.naturalHeight === 0
  ) {

    const lazySource =
      getLazyImageSource(image);

    if (
      lazySource &&
      lazySource !== source
    ) {
      return false;
    }

    return true;
  }

  /*
   * 1x1.
   */
  if (
    image.naturalWidth === 1 &&
    image.naturalHeight === 1
  ) {

    const lazySource =
      getLazyImageSource(image);

    if (
      lazySource &&
      lazySource !== source
    ) {
      return false;
    }

    return true;
  }

  /*
   * Very small images.
   */
  if (
    image.naturalWidth < MIN_WIDTH ||
    image.naturalHeight < MIN_HEIGHT
  ) {

    const lazySource =
      getLazyImageSource(image);

    if (
      lazySource &&
      lazySource !== source
    ) {
      return false;
    }

    return true;
  }

  return isTinyPlaceholderURL(
    source
  );
}

/*
 * ---------------------------------------------------------
 * PLACEHOLDER URL
 * ---------------------------------------------------------
 */
function isTinyPlaceholderURL(
  source: string
): boolean {

  const value =
    source.toLowerCase();

  /*
   * Tiny GIF data URLs.
   */
  if (
    value.startsWith(
      "data:image/gif"
    )
  ) {

    if (
      value.length < 200
    ) {
      return true;
    }
  }

  /*
   * Common 1x1 GIF signatures.
   */
  if (
    value.includes(
      "r0lgodlhaqaba"
    ) ||
    value.includes(
      "r0lgodlhaqab"
    )
  ) {
    return true;
  }

  const placeholderKeywords = [
    "pixel.gif",
    "tracking.gif",
    "spacer.gif",
    "transparent.gif",
    "1x1.gif",
    "1x1.png",
    "blank.gif",
    "blank.png",
    "placeholder.gif",
    "placeholder.png",
  ];

  for (
    const keyword of
    placeholderKeywords
  ) {

    if (
      value.includes(keyword)
    ) {
      return true;
    }
  }

  return false;
}

/*
 * ---------------------------------------------------------
 * URL VALIDATION
 * ---------------------------------------------------------
 */
function isUsableImageURL(
  source: string
): boolean {

  if (!source) {
    return false;
  }

  const value =
    source.trim();

  if (!value) {
    return false;
  }

  /*
   * Data URL.
   */
  if (
    value.startsWith(
      "data:image/"
    )
  ) {
    return true;
  }

  /*
   * Blob URL.
   */
  if (
    value.startsWith("blob:")
  ) {
    return true;
  }

  /*
   * HTTP/HTTPS.
   */
  if (
    value.startsWith("http://") ||
    value.startsWith("https://") ||
    value.startsWith("//")
  ) {
    return true;
  }

  /*
   * IMPORTANT:
   *
   * Local PC images.
   */
  if (
    value.startsWith("file:")
  ) {
    return true;
  }

  /*
   * Relative URLs.
   */
  if (
    value.startsWith("/") ||
    value.startsWith("./") ||
    value.startsWith("../")
  ) {
    return true;
  }

  return false;
}

/*
 * ---------------------------------------------------------
 * RESOLVE IMAGE URL
 * ---------------------------------------------------------
 */
function resolveImageURL(
  source: string
): string {

  try {
    return new URL(
      source,
      document.baseURI
    ).href;
  } catch {
    return source;
  }
}

/*
 * ---------------------------------------------------------
 * NORMALIZE IMAGE URL
 * ---------------------------------------------------------
 */
function normalizeImageSource(
  source: string
): string {

  try {

    const url =
      new URL(
        source,
        document.baseURI
      );

    /*
     * Remove fragment.
     */
    url.hash = "";

    return url.href;

  } catch {

    return source.trim();
  }
}

/*
 * ---------------------------------------------------------
 * ALT TEXT
 * ---------------------------------------------------------
 */
function getImageAltFromAttributes(
  image: HTMLImageElement
): string {

  const attributes = [
    "data-alt",
    "data-title",
    "title",
  ];

  for (
    const attribute of
    attributes
  ) {

    const value =
      image.getAttribute(
        attribute
      );

    if (value) {
      return value;
    }
  }

  return "";
}

/*
 * ---------------------------------------------------------
 * IMAGE FORMAT
 * ---------------------------------------------------------
 */
function getImageFormat(
  src: string
): string {

  const value =
    src.toLowerCase();

  /*
   * Data URLs.
   */
  if (
    value.startsWith(
      "data:image/svg+xml"
    )
  ) {
    return "SVG";
  }

  if (
    value.startsWith(
      "data:image/png"
    )
  ) {
    return "PNG";
  }

  if (
    value.startsWith(
      "data:image/jpeg"
    ) ||
    value.startsWith(
      "data:image/jpg"
    )
  ) {
    return "JPEG";
  }

  if (
    value.startsWith(
      "data:image/webp"
    )
  ) {
    return "WebP";
  }

  if (
    value.startsWith(
      "data:image/gif"
    )
  ) {
    return "GIF";
  }

  if (
    value.startsWith(
      "data:image/avif"
    )
  ) {
    return "AVIF";
  }

  /*
   * Blob.
   */
  if (
    value.startsWith("blob:")
  ) {
    return "Blob";
  }

  /*
   * HTTP / HTTPS / FILE.
   */
  try {

    const url =
      new URL(
        src,
        document.baseURI
      );

    const pathname =
      decodeURIComponent(
        url.pathname
      ).toLowerCase();

    if (
      pathname.endsWith(".svg")
    ) {
      return "SVG";
    }

    if (
      pathname.endsWith(".png")
    ) {
      return "PNG";
    }

    if (
      pathname.endsWith(".jpg") ||
      pathname.endsWith(".jpeg")
    ) {
      return "JPEG";
    }

    if (
      pathname.endsWith(".webp")
    ) {
      return "WebP";
    }

    if (
      pathname.endsWith(".gif")
    ) {
      return "GIF";
    }

    if (
      pathname.endsWith(".avif")
    ) {
      return "AVIF";
    }

  } catch {
    // Ignore invalid URLs.
  }

  return "Unknown";
}

/*
 * ---------------------------------------------------------
 * BLOB URL → DATA URL
 * ---------------------------------------------------------
 */
export async function blobURLToDataURL(
  imageSrc: string
): Promise<string> {

  if (
    !imageSrc.startsWith("blob:")
  ) {
    throw new Error(
      "The provided URL is not a blob URL."
    );
  }

  const response =
    await fetch(imageSrc);

  if (!response.ok) {
    throw new Error(
      `Could not fetch blob image: HTTP ${response.status}`
    );
  }

  const blob =
    await response.blob();

  return blobToDataURL(blob);
}

/*
 * ---------------------------------------------------------
 * BLOB → DATA URL
 * ---------------------------------------------------------
 */
function blobToDataURL(
  blob: Blob
): Promise<string> {

  return new Promise(
    (
      resolve,
      reject
    ) => {

      const reader =
        new FileReader();

      reader.onload =
        () => {

          if (
            typeof reader.result ===
            "string"
          ) {

            resolve(
              reader.result
            );

          } else {

            reject(
              new Error(
                "Could not convert image Blob to Data URL."
              )
            );
          }
        };

      reader.onerror =
        () => {

          reject(
            new Error(
              "Could not read image Blob."
            )
          );
        };

      reader.readAsDataURL(
        blob
      );
    }
  );
}

/*
 * ---------------------------------------------------------
 * FILE URL → DATA URL
 * ---------------------------------------------------------
 *
 * This function is useful when the content script
 * itself has access to the local file.
 *
 * NOTE:
 *
 * Chrome's built-in image viewer may still prevent
 * direct file:// fetches. The popup/background layer
 * should use a screenshot fallback for that case.
 */
async function fileURLToDataURL(
  imageSrc: string
): Promise<string> {

  const response =
    await fetch(
      imageSrc
    );

  if (!response.ok) {
    throw new Error(
      `Could not fetch local image: HTTP ${response.status}`
    );
  }

  const blob =
    await response.blob();

  return blobToDataURL(blob);
}

/*
 * ---------------------------------------------------------
 * IMAGE → DATA URL
 * ---------------------------------------------------------
 */
export async function imageToDataURL(
  imageSrc: string
): Promise<string> {

  if (!imageSrc) {
    throw new Error(
      "Image source is empty."
    );
  }

  /*
   * DATA URL
   */
  if (
    imageSrc.startsWith("data:")
  ) {
    return imageSrc;
  }

  /*
   * BLOB URL
   */
  if (
    imageSrc.startsWith("blob:")
  ) {
    return blobURLToDataURL(
      imageSrc
    );
  }

  /*
   * LOCAL FILE
   *
   * This is the important addition.
   */
  if (
    imageSrc.startsWith("file:")
  ) {
    return fileURLToDataURL(
      imageSrc
    );
  }

  /*
   * HTTP / HTTPS
   */
  if (
    imageSrc.startsWith("http://") ||
    imageSrc.startsWith("https://")
  ) {

    const response =
      await fetch(
        imageSrc,
        {
          credentials: "include",
        }
      );

    if (!response.ok) {
      throw new Error(
        `Could not fetch image: HTTP ${response.status}`
      );
    }

    const blob =
      await response.blob();

    return blobToDataURL(
      blob
    );
  }

  /*
   * Relative URL.
   */
  const absoluteURL =
    resolveImageURL(
      imageSrc
    );

  if (
    absoluteURL !== imageSrc
  ) {
    return imageToDataURL(
      absoluteURL
    );
  }

  throw new Error(
    `Unsupported image URL: ${imageSrc}`
  );
}

/*
 * ---------------------------------------------------------
 * CHECK WHETHER CURRENT PAGE IS A LOCAL FILE
 * ---------------------------------------------------------
 */
export function isLocalFilePage(): boolean {
  return (
    window.location.protocol ===
    "file:"
  );
}

/*
 * ---------------------------------------------------------
 * GET LOCAL FILE PAGE URL
 * ---------------------------------------------------------
 */
export function getCurrentFileURL(): string {
  if (
    !isLocalFilePage()
  ) {
    return "";
  }

  return window.location.href;
}