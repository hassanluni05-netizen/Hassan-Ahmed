
import { Product, LookbookItem } from './types';

export const INITIAL_PRODUCTS: Product[] = [
  {
    id: '1',
    name: 'Silk Nocturne Gown',
    price: 1250,
    category: 'Evening Wear',
    description: 'A liquid silk floor-length gown with a plunging neckline and hand-stitched detailing.',
    image: 'https://images.unsplash.com/photo-1595777457583-95e059959563?q=80&w=800',
    sizes: ['XS', 'S', 'M', 'L'],
    inStock: true,
    featured: true
  },
  {
    id: '2',
    name: 'Cashmere Cloud Overcoat',
    price: 890,
    category: 'Outerwear',
    description: 'Unstructured oversized coat crafted from the finest Grade A cashmere.',
    image: 'https://images.unsplash.com/photo-1539533018447-63fcce2678e3?q=80&w=800',
    sizes: ['S', 'M', 'L', 'XL'],
    inStock: true,
    featured: true
  },
  {
    id: '3',
    name: 'Onyx Tailored Blazer',
    price: 450,
    category: 'Formal',
    description: 'Sharp shoulders and a cinched waist define this contemporary power suit staple.',
    image: 'https://images.unsplash.com/photo-1591047139829-d91aecb6caea?q=80&w=800',
    sizes: ['S', 'M', 'L'],
    inStock: true
  },
  {
    id: '4',
    name: 'Ethereal Linen Shirt',
    price: 180,
    category: 'Casual',
    description: 'Breathable, sun-bleached linen with shell buttons and relaxed fit.',
    image: 'https://images.unsplash.com/photo-1596755094514-f87e34085b2c?q=80&w=800',
    sizes: ['S', 'M', 'L', 'XL'],
    inStock: true
  }
];

export const LOOKBOOK_ITEMS: LookbookItem[] = [
  {
    id: 'lb1',
    title: 'Vanguard of Silence',
    subtitle: 'Chapter I: The Monolith',
    image: 'https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?q=80&w=1200',
    linkedProducts: ['3', '6']
  },
  {
    id: 'lb2',
    title: 'Liquid Architect',
    subtitle: 'Chapter II: Flow & Form',
    image: 'https://images.unsplash.com/photo-1490481651871-ab68de25d43d?q=80&w=1200',
    linkedProducts: ['1']
  },
  {
    id: 'lb3',
    title: 'Tuscan Morning',
    subtitle: 'Chapter III: Raw Earth',
    image: 'https://images.unsplash.com/photo-1485462537746-965f33f7f6a7?q=80&w=1200',
    linkedProducts: ['4']
  }
];

export const CATEGORIES = ['All', 'Evening Wear', 'Outerwear', 'Formal', 'Casual', 'Footwear'];
