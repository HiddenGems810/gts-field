import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "GTS Field — Surveillance Operations",
    short_name: "GTS Field",
    description:
      "Mobile-first surveillance installation, device commissioning, PM review, and closeout platform.",
    start_url: "/demo",
    display: "standalone",
    background_color: "#050705",
    theme_color: "#050705",
    icons: [
      {
        src: "/icon.png",
        sizes: "1024x1024",
        type: "image/png",
      },
      {
        src: "/brand/gts-field-symbol.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
