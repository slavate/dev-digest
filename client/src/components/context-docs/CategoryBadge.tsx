"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@devdigest/ui";
import type { ContextCategory } from "@devdigest/shared";
import { CATEGORY_COLORS } from "./constants";

export function CategoryBadge({ category }: { category: ContextCategory }) {
  const t = useTranslations("context");
  const { color, bg } = CATEGORY_COLORS[category];
  return (
    <Badge color={color} bg={bg}>
      {t(`category.${category}`)}
    </Badge>
  );
}
