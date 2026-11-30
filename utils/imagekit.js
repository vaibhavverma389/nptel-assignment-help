const ImageKit = require("imagekit");

let imagekit;

try {
  if (
    process.env.IMAGEKIT_PUBLIC_KEY &&
    process.env.IMAGEKIT_PRIVATE_KEY &&
    process.env.IMAGEKIT_URL_ENDPOINT
  ) {
    imagekit = new ImageKit({
      publicKey: process.env.IMAGEKIT_PUBLIC_KEY,
      privateKey: process.env.IMAGEKIT_PRIVATE_KEY,
      urlEndpoint: process.env.IMAGEKIT_URL_ENDPOINT
    });
  } else {
    // Graceful fallback when ImageKit environment variables are missing (e.g. initial cloud deploy)
    imagekit = {
      upload: async ({ fileName }) => {
        console.warn("⚠️ ImageKit keys not configured. Simulating upload for:", fileName);
        return {
          url: "https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf",
          name: fileName || "document.pdf"
        };
      }
    };
  }
} catch (err) {
  console.error("ImageKit initialization error:", err.message);
  imagekit = {
    upload: async () => ({ url: "#", name: "document.pdf" })
  };
}

module.exports = imagekit;
