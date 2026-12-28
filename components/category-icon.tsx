'use client';
import {
  Code2,
  BookOpen,
  Heart,
  Coffee,
  Briefcase,
  Pencil,
  Dumbbell,
  Music,
  Plane,
  Sparkles,
  Target,
  Folder,
  Clock3,
} from 'lucide-react';
import type { Category } from '@/lib/core';
const iconMap: Record<string, typeof Clock3> = {
  code: Code2,
  book: BookOpen,
  heart: Heart,
  coffee: Coffee,
  briefcase: Briefcase,
  pencil: Pencil,
  dumbbell: Dumbbell,
  music: Music,
  plane: Plane,
  sparkles: Sparkles,
  target: Target,
  folder: Folder,
};
export function CategoryIcon({
  category,
  size = 18,
}: {
  category?: Pick<Category, 'color' | 'icon' | 'style'>;
  size?: number;
}) {
  const Icon = iconMap[category?.icon || 'folder'] || Folder;
  const color = category?.color || '#8293a2';
  return (
    <span
      className="category-icon"
      style={{
        color: category?.style === 'solid' ? 'white' : color,
        background:
          category?.style === 'solid'
            ? color
            : category?.style === 'outline'
              ? 'transparent'
              : color + '15',
        border:
          category?.style === 'outline' ? '1px solid ' + color : undefined,
      }}
    >
      <Icon size={size} />
    </span>
  );
}
