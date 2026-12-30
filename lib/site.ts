import { DEFAULT_WEB_URL } from "@bootstack/core";

export const SITE = {
  url: DEFAULT_WEB_URL,
  repo: "https://github.com/lilrau/bootstack",
} as const;

export const AUTHOR = {
  name: "Raul Souza",
  links: {
    portfolio: "https://lilrau-portfolio.vercel.app/",
    linkedin: "https://www.linkedin.com/in/lilrau/",
    github: "https://github.com/lilrau",
    email: "mailto:raul.moonrocklabs@gmail.com",
  },
} as const;
