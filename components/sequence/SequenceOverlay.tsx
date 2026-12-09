"use client";

import { useEffect, useRef } from "react";
import { CHAPTERS } from "@/lib/sequence/timeline";
import { clamp01, scroller, seq, smooth, timelineToScroll } from "@/lib/sequence/store";

export const CATEGORY_LABELS: Record<string, string> = {
  all: "All", hospital: "Hospitals", transport: "Transport", education: "Schools", entertainment: "Leisure",
};

type Props = {
  ready: boolean;
  categories: string[];
  category: string;
  setCategory: (c: string) => void;
  routeLabel: string;
  routeLengthM: number | null;
};

const pad = (n: number) => String(n).padStart(2, "0");
