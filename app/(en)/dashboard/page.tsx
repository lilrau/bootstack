import type { Metadata } from "next";
import { Builder } from "@/components/builder/builder";

export const metadata: Metadata = {
  title: "Build your setup",
  description: "Pick apps, choose where each one comes from, and get an install script for your Linux distro.",
  alternates: { canonical: "/dashboard" },
};

export default function DashboardPage() {
  return <Builder />;
}
