/**
 * Rich, realistic Women's Imitation & Demi-Fine Jewellery catalog data for seedAllData.js
 * Inspired by modern Indian demi-fine & imitation jewellery brands (like Palmonas / Zeraki).
 *
 * - 1 Category Type: Women only
 * - 10 Parent Categories with real Unsplash jewellery image URLs
 * - 20 Subcategories (2 per parent category)
 * - 120 Products (6 per subcategory) with real Unsplash image URLs,
 *   unique slugs, SKU metadata, pricing tiers, highlights, specifications, and SEO fields.
 */

const CATEGORY_TYPES = [
  { name: 'Women', description: 'Women imitation, anti-tarnish, and demi-fine jewellery collection' },
];

// Curated Unsplash jewellery photo IDs grouped by jewellery category
const IMAGE_POOLS = {
  necklaces: [
    'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1515562141207-7a88fb7ce338?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1611591437281-460bfbe1220a?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1599643477877-530eb83abc8e?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1602173574767-37ac01994b2a?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1506630448388-4e683c67ddb0?auto=format&fit=crop&w=800&q=80',
  ],
  earrings: [
    'https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1630019852942-f89202989a59?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1629224316810-9d8805b95e76?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1589128777073-263566ae5e4d?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1617038220319-276d3cfab638?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1598560917505-59a3ad559071?auto=format&fit=crop&w=800&q=80',
  ],
  rings: [
    'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1603561591411-07134e71a2a9?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1589674781759-c21c37956a44?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1602751584552-8ba73aad10e1?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1598560917807-1bae44bd2be8?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1611085583191-a3b181a88401?auto=format&fit=crop&w=800&q=80',
  ],
  bracelets: [
    'https://images.unsplash.com/photo-1611591437281-460bfbe1220a?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1573408301185-9146fe634ad0?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1602173574767-37ac01994b2a?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1611652022419-a9419f74343d?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1535632787350-4e68ef0ac584?auto=format&fit=crop&w=800&q=80',
  ],
  bridal: [
    'https://images.unsplash.com/photo-1601121141461-9d6647bca1ed?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1599643477877-530eb83abc8e?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1515562141207-7a88fb7ce338?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1617038260897-41a1f14a8ca0?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1602751584552-8ba73aad10e1?auto=format&fit=crop&w=800&q=80',
  ],
  pearls: [
    'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1589128777073-263566ae5e4d?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1611085583191-a3b181a88401?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1515562141207-7a88fb7ce338?auto=format&fit=crop&w=800&q=80',
  ],
};

// 10 Women's Imitation Jewellery Parent Categories × 2 Subcategories × 6 Items = 120 Products
const CATEGORIES = [
  {
    name: 'Necklaces & Pendants',
    slug: 'necklaces-pendants',
    prefix: 'NCK',
    type: 'Women',
    product_type: 'women',
    description: 'Anti-tarnish 18K gold-plated pendant necklaces, layered chains, and daily wear designs.',
    image: IMAGE_POOLS.necklaces[0],
    subcategories: [
      {
        name: 'Layered & Chain Necklaces',
        slug: 'layered-chain-necklaces',
        prefix: 'LCN',
        pool: 'necklaces',
        items: [
          ['Palmonas Style Herringbone Snake Chain', 'HBC-101', '18K Gold', 240, 390, 699, 540, '316L Stainless Steel', '18K Gold PVD Anti-Tarnish', '16 in + 2 in ext'],
          ['Double Layer Coin Pendant Necklace', 'DLC-102', 'Yellow Gold', 260, 420, 749, 580, 'Brass Alloy', '18K Gold Micron Plated', '16 in / 18 in'],
          ['Paperclip Link Toggle Chain Necklace', 'PLC-103', 'Gold', 220, 360, 649, 499, '316L Stainless Steel', 'Waterproof Gold Plated', '17 in'],
          ['Triple Tier Box Chain Choker Set', 'TBC-104', 'Rose Gold', 290, 460, 799, 620, 'Stainless Steel', 'Rose Gold Anti-Tarnish', '14-18 in Adjustable'],
          ['Rope Twist Everyday Gold Chain', 'RTC-105', '18K Gold', 210, 340, 599, 460, '316L Stainless Steel', 'Sweatproof Gold Finish', '18 in'],
          ['Minimal Figaro Link Collar Chain', 'FLC-106', 'Antique Gold', 230, 370, 679, 520, 'Brass', 'Matte 18K Gold Plated', '16 in + 2 in ext'],
        ],
      },
      {
        name: 'Pendant Necklaces',
        slug: 'pendant-necklaces',
        prefix: 'PND',
        pool: 'necklaces',
        items: [
          ['Solitaire CZ Drop Pendant Necklace', 'SOL-201', 'Gold White', 190, 310, 549, 420, '316L Stainless Steel', '18K Gold Plated', '16 in'],
          ['Hearts Forever Interlock Pendant', 'HFI-202', 'Rose Gold', 220, 350, 629, 480, 'Stainless Steel', 'Anti-Tarnish Rose Gold', '16 in + 2 in ext'],
          ['Evil Eye Enamel Lucky Pendant', 'EVE-203', 'Blue Gold', 200, 320, 579, 445, 'Brass Alloy', '18K Gold & Enamel', '16 in'],
          ['Sunburst Mother of Pearl Pendant', 'SMP-204', 'Ivory Gold', 270, 430, 749, 580, '316L Stainless Steel', 'Waterproof Gold Plated', '17 in'],
          ['Butterfly Crystal Dainty Pendant', 'BCP-205', 'Silver', 185, 299, 529, 410, '925 Look Brass', 'Rhodium Anti-Tarnish', '16 in'],
          ['Infinity Knot AD Stone Pendant', 'IKP-206', 'Gold', 210, 340, 599, 465, 'Brass', '18K Gold Micron Plated', '16 in + 2 in ext'],
        ],
      },
    ],
  },
  {
    name: 'Earrings',
    slug: 'earrings',
    prefix: 'EAR',
    type: 'Women',
    product_type: 'women',
    description: 'Lightweight anti-tarnish hoops, huggies, studs, and statement drop earrings.',
    image: IMAGE_POOLS.earrings[0],
    subcategories: [
      {
        name: 'Hoops & Huggies',
        slug: 'hoops-huggies',
        prefix: 'HPH',
        pool: 'earrings',
        items: [
          ['Chunky Croissant Dome Hoops', 'CDH-301', '18K Gold', 160, 260, 499, 380, '316L Stainless Steel', 'Waterproof Gold Plated', '22 mm'],
          ['Twisted Rope Minimal Huggie Hoops', 'TRH-302', 'Yellow Gold', 140, 230, 429, 330, 'Stainless Steel', 'Anti-Tarnish Gold', '16 mm'],
          ['CZ Pave Hinged Huggie Earrings', 'CPH-303', 'Rose Gold', 175, 280, 529, 410, 'Brass Alloy', 'Rose Gold Rhodium', '14 mm'],
          ['Teardrop Hollow Chunky Hoops', 'TDH-304', 'Gold', 180, 290, 549, 420, 'Hypoallergenic Steel', '18K Gold PVD', '28 mm'],
          ['Double Layer Linked Hoop Earrings', 'DLH-305', 'Silver', 165, 265, 499, 385, 'Stainless Steel', 'Mirror Rhodium Finish', '20 mm'],
          ['Pearl Charm Detachable Hoops', 'PCH-306', 'Pearl Gold', 190, 310, 579, 445, 'Brass & Faux Pearl', '18K Gold Plated', '18 mm'],
        ],
      },
      {
        name: 'Studs & Drops',
        slug: 'studs-drops',
        prefix: 'STD',
        pool: 'earrings',
        items: [
          ['Clover Enamel Iconic Stud Earrings', 'CLS-401', 'Black Gold', 150, 240, 449, 345, '316L Stainless Steel', 'Anti-Tarnish Gold', '12 mm'],
          ['Crystal Floral Dangle Drop Earrings', 'CFD-402', 'White Gold', 210, 340, 599, 465, 'Brass & AD Stone', 'Rhodium Plated', '38 mm'],
          ['Emerald Cut Solitaire Studs', 'ECS-403', 'Green Gold', 165, 265, 499, 380, 'Brass & CZ', '18K Gold Plated', '10 mm'],
          ['Molten Gold Organic Drop Earrings', 'MGD-404', '18K Gold', 185, 295, 549, 425, 'Stainless Steel', 'Waterproof Gold', '32 mm'],
          ['Starburst North Star Stud Earrings', 'SNS-405', 'Gold', 135, 220, 399, 310, 'Stainless Steel', '18K Gold Plated', '11 mm'],
          ['Long Tassel Chain Threader Drops', 'LTC-406', 'Rose Gold', 170, 275, 499, 390, 'Brass Alloy', 'Rose Gold Anti-Tarnish', '55 mm'],
        ],
      },
    ],
  },
  {
    name: 'Rings',
    slug: 'rings',
    prefix: 'RNG',
    type: 'Women',
    product_type: 'women',
    description: 'Adjustable stacking rings, solitaire AD rings, and anti-tarnish bands.',
    image: IMAGE_POOLS.rings[0],
    subcategories: [
      {
        name: 'Solitaire & Cocktail Rings',
        slug: 'solitaire-cocktail-rings',
        prefix: 'SCR',
        pool: 'rings',
        items: [
          ['Cushion Cut AD Solitaire Ring', 'CSR-501', 'Gold White', 170, 275, 529, 410, 'Brass & AAA CZ', '18K Gold Plated', 'Adjustable'],
          ['Oval Emerald Halo Cocktail Ring', 'OEH-502', 'Emerald Gold', 210, 340, 629, 485, 'Brass Alloy', 'Micron Gold Plated', 'Adjustable'],
          ['Pear Shape Crystal Open Wrap Ring', 'PSW-503', 'Silver', 160, 260, 499, 380, 'Copper Alloy', 'Rhodium Anti-Tarnish', 'Adjustable'],
          ['Marquise Cluster Bridal Ring', 'MCB-504', 'Rose Gold', 230, 370, 679, 525, 'Brass & AD', 'Rose Gold Plated', 'Size 6-8'],
          ['Black Onyx Signet Fashion Ring', 'BOS-505', 'Black Gold', 180, 290, 549, 420, '316L Stainless Steel', 'Waterproof Gold PVD', 'Size 7'],
          ['Teardrop Pink Sapphire Look Ring', 'TPS-506', 'Pink Gold', 195, 315, 579, 445, 'Brass & CZ', '18K Gold Finish', 'Adjustable'],
        ],
      },
      {
        name: 'Bands & Stacking Rings',
        slug: 'bands-stacking-rings',
        prefix: 'BSR',
        pool: 'rings',
        items: [
          ['Twisted Eternity Thin Band Ring', 'TEB-601', '18K Gold', 120, 195, 349, 270, '316L Stainless Steel', 'Anti-Tarnish Gold', 'Size 6-9'],
          ['Croissant Ribbed Dome Band Ring', 'CRD-602', 'Yellow Gold', 150, 240, 449, 345, 'Stainless Steel', 'Waterproof Gold', 'Adjustable'],
          ['5-Piece Minimalist Stack Ring Set', 'MSR-603', 'Mixed Gold', 240, 380, 699, 540, 'Brass Alloy', '18K Gold Plated', 'Free Size'],
          ['Heart Cutout Promise Band Ring', 'HCP-604', 'Rose Gold', 130, 210, 399, 310, '316L Stainless Steel', 'Rose Gold PVD', 'Size 7'],
          ['Wave Textured Sleek Thumb Ring', 'WTS-605', 'Silver', 125, 200, 379, 290, 'Stainless Steel', 'Mirror Rhodium', 'Adjustable'],
          ['Roman Numeral Couple Style Band', 'RNB-606', 'Gold', 145, 235, 429, 330, 'Titanium Steel', 'Anti-Tarnish Gold', 'Size 6-8'],
        ],
      },
    ],
  },
  {
    name: 'Bracelets & Kadas',
    slug: 'bracelets-kadas',
    prefix: 'BRC',
    type: 'Women',
    product_type: 'women',
    description: 'Signature waterproof nail cuffs, clover bracelets, tennis chains, and kadas.',
    image: IMAGE_POOLS.bracelets[0],
    subcategories: [
      {
        name: 'Cuff & Kada Bracelets',
        slug: 'cuff-kada-bracelets',
        prefix: 'CKB',
        pool: 'bracelets',
        items: [
          ['Classic Screw Oval Hinged Kada', 'CSK-701', '18K Gold', 290, 470, 849, 650, '316L Stainless Steel', 'Waterproof Gold PVD', '2.4 / 2.6'],
          ['Minimalist Bent Nail Cuff Bracelet', 'BNC-702', 'Yellow Gold', 270, 440, 799, 610, '316L Stainless Steel', 'Anti-Tarnish Gold', 'Free Size'],
          ['Roman Numeral Crystal Oval Kada', 'RNK-703', 'Rose Gold', 310, 495, 899, 690, 'Stainless Steel', 'Rose Gold Finish', '2.4 / 2.6'],
          ['Hammered Open Cuff Statement Kada', 'HOK-704', 'Matte Gold', 260, 420, 749, 580, 'Brass Alloy', 'Brushed 18K Gold', 'Adjustable'],
          ['Dual Tone Twisted Cable Kada', 'DTK-705', 'Silver Gold', 280, 450, 799, 620, 'Stainless Steel', 'Dual Tone Anti-Tarnish', 'Open Cuff'],
          ['AD Stone Half-Pave Slim Kada', 'APK-706', 'White Gold', 330, 520, 949, 730, 'Brass & AAA CZ', 'Rhodium Micron Plated', '2.4 / 2.6'],
        ],
      },
      {
        name: 'Chain & Tennis Bracelets',
        slug: 'chain-tennis-bracelets',
        prefix: 'CTB',
        pool: 'bracelets',
        items: [
          ['5-Motif Clover Lucky Charm Bracelet', 'CLC-801', 'Black Gold', 250, 400, 729, 560, '316L Stainless Steel', '18K Gold & Enamel', '6.5 in + ext'],
          ['Classic CZ Line Tennis Bracelet', 'CTN-802', 'Silver White', 280, 450, 799, 620, 'Brass & AAA AD', 'Rhodium Anti-Tarnish', '7 in'],
          ['Heart Charm Delicate Chain Bracelet', 'HCB-803', 'Rose Gold', 195, 315, 579, 445, 'Stainless Steel', 'Waterproof Rose Gold', '6.5 in + ext'],
          ['Beaded Evil Eye Slider Bracelet', 'BEB-804', 'Gold Blue', 210, 340, 599, 465, 'Brass Alloy', '18K Gold Plated', 'Adjustable'],
          ['Pearl & Link Dual Strand Bracelet', 'PLB-805', 'Pearl Gold', 220, 355, 649, 495, 'Steel & Faux Pearl', '18K Gold Finish', '6.5 in + ext'],
          ['Snake Chain Minimal Everyday Bracelet', 'SCB-806', '18K Gold', 190, 305, 549, 425, '316L Stainless Steel', 'Sweatproof Gold PVD', '7 in'],
        ],
      },
    ],
  },
  {
    name: 'Mangalsutras',
    slug: 'mangalsutras',
    prefix: 'MNG',
    type: 'Women',
    product_type: 'women',
    description: 'Modern short daily-wear mangalsutras inspired by contemporary minimalist designs.',
    image: IMAGE_POOLS.necklaces[1],
    subcategories: [
      {
        name: 'Modern Short Mangalsutras',
        slug: 'modern-short-mangalsutras',
        prefix: 'MSM',
        pool: 'necklaces',
        items: [
          ['Solitaire Round AD Daily Mangalsutra', 'SRM-901', 'Gold Black', 240, 390, 699, 540, 'Brass & Black Beads', '18K Gold Micron', '16 in'],
          ['Infinity Heart Minimal Mangalsutra', 'IHM-902', '18K Gold', 250, 405, 729, 560, '316L Steel & Beads', 'Anti-Tarnish Gold', '16 in + 2 in'],
          ['Teardrop Diamond-Look Mangalsutra', 'TDM-903', 'Yellow Gold', 260, 420, 749, 580, 'Brass & AAA CZ', '18K Gold Plated', '17 in'],
          ['Floral Bar Pendant Short Mangalsutra', 'FBM-904', 'Rose Gold', 245, 395, 699, 545, 'Brass Alloy', 'Rose Gold Plated', '16 in'],
          ['Crescent Moon Modern Mangalsutra', 'CMM-905', 'Gold', 235, 380, 679, 520, 'Stainless Steel', 'Waterproof Gold', '16 in + ext'],
          ['Geometric Hexagonal AD Mangalsutra', 'GHM-906', 'Gold Black', 265, 425, 779, 595, 'Brass & AD Stone', '18K Gold Plated', '17 in'],
        ],
      },
      {
        name: 'Bracelet & Traditional Mangalsutras',
        slug: 'bracelet-traditional-mangalsutras',
        prefix: 'BTM',
        pool: 'bracelets',
        items: [
          ['Evil Eye Mangalsutra Wrist Bracelet', 'EBM-1001', 'Gold Black', 220, 355, 649, 495, 'Brass & Black Beads', '18K Gold Plated', 'Adjustable'],
          ['Infinity Chain Mangalsutra Bracelet', 'IBM-1002', '18K Gold', 210, 340, 599, 465, 'Stainless Steel', 'Anti-Tarnish Gold', '6.5 in + ext'],
          ['Classic Vati Double Line Mangalsutra', 'CVM-1003', 'Antique Gold', 320, 510, 899, 695, 'Brass Alloy', 'Temple Gold Finish', '24 in'],
          ['Peacock Motif Long Festive Mangalsutra', 'PFM-1004', 'Gold', 350, 560, 999, 770, 'Brass & AD', '18K Gold Micron', '26 in'],
          ['Solitaire Slider Mangalsutra Bracelet', 'SSB-1005', 'Rose Gold', 230, 370, 679, 520, 'Brass & CZ', 'Rose Gold Finish', 'Adjustable'],
          ['Double Layer Temple Coin Mangalsutra', 'DTC-1006', 'Yellow Gold', 360, 575, 1049, 810, 'Brass Alloy', 'Matte Gold Plated', '24 in'],
        ],
      },
    ],
  },
  {
    name: 'Bridal & Festive Sets',
    slug: 'bridal-festive-sets',
    prefix: 'BRF',
    type: 'Women',
    product_type: 'women',
    description: 'Statement kundan, polki, and American diamond necklace sets for weddings and festivals.',
    image: IMAGE_POOLS.bridal[0],
    subcategories: [
      {
        name: 'Kundan & Polki Sets',
        slug: 'kundan-polki-sets',
        prefix: 'KPS',
        pool: 'bridal',
        items: [
          ['Royal Kundan Bridal Choker Set', 'RKC-1101', 'Pearl Gold', 980, 1550, 2799, 2150, 'Brass & Kundan', 'Meenakari Gold Finish', 'Full Set'],
          ['Emerald Drop Polki Necklace Set', 'EDP-1102', 'Green Gold', 1120, 1780, 3199, 2450, 'Brass & Uncut Polki', '22K Look Gold', 'Necklace + Earrings'],
          ['Rajasthani Bridal Rani Haar Set', 'RRH-1103', 'Maroon Gold', 1250, 1980, 3499, 2690, 'Brass & Kundan Pearls', 'Antique Gold Finish', 'Haram + Choker'],
          ['Pastel Mint Kundan Festive Set', 'PMK-1104', 'Mint Gold', 820, 1290, 2299, 1780, 'Alloy & Kundan', 'Gold Micron Plated', '3-Piece Set'],
          ['Blush Pink Meenakari Jhumka Set', 'BPM-1105', 'Pink Gold', 880, 1390, 2499, 1920, 'Brass & Meenakari', 'Antique Gold', 'Necklace + Jhumkas'],
          ['Lotus Motif Polki Maangtikka Set', 'LMP-1106', 'Ivory Gold', 940, 1490, 2699, 2080, 'Brass & Pearl', '22K Look Finish', '3-Piece Set'],
        ],
      },
      {
        name: 'American Diamond (AD) Sets',
        slug: 'american-diamond-sets',
        prefix: 'ADS',
        pool: 'bridal',
        items: [
          ['Reception Layered AD Choker Set', 'RLA-1201', 'Silver White', 1050, 1680, 2999, 2290, 'Brass & AAA AD', 'Rhodium Plated', 'Necklace + Earrings'],
          ['Emerald Green AD Tennis Set', 'EGA-1202', 'Emerald Silver', 920, 1460, 2599, 1999, 'Copper Alloy & CZ', 'White Gold Finish', '2-Piece Set'],
          ['Ruby Drop Floral AD Necklace Set', 'RDA-1203', 'Ruby Rose Gold', 960, 1520, 2699, 2090, 'Brass & AD Stone', 'Rose Gold Rhodium', '2-Piece Set'],
          ['Princess Tear-Drop AD Bridal Set', 'PTA-1204', 'Silver', 1180, 1890, 3399, 2590, 'Brass & AAA CZ', 'High-Polish Rhodium', 'Full Bridal Set'],
          ['Minimal Cocktail AD Collar Set', 'MCA-1205', 'White Gold', 780, 1240, 2199, 1690, 'Brass Alloy', 'Rhodium Anti-Tarnish', '2-Piece Set'],
          ['Sapphire Blue AD Partywear Set', 'SBA-1206', 'Blue Silver', 890, 1420, 2499, 1930, 'Brass & CZ', 'Silver Micron Plated', '2-Piece Set'],
        ],
      },
    ],
  },
  {
    name: 'Traditional Jhumkas & Chandbalis',
    slug: 'jhumkas-chandbalis',
    prefix: 'JHM',
    type: 'Women',
    product_type: 'women',
    description: 'Handcrafted temple jhumkas, oxidised silver drops, and pearl chandbalis.',
    image: IMAGE_POOLS.earrings[1],
    subcategories: [
      {
        name: 'Pearl & Gold Jhumkas',
        slug: 'pearl-gold-jhumkas',
        prefix: 'PGJ',
        pool: 'earrings',
        items: [
          ['Kemp Temple Bell Jhumka Earrings', 'KTB-1301', 'Ruby Gold', 240, 385, 699, 540, 'Brass & Kemp Stone', 'Matte Temple Gold', '55 mm'],
          ['Double Tier Pearl Tassel Jhumkas', 'DTP-1302', 'Pearl Gold', 210, 340, 599, 465, 'Brass & Faux Pearl', 'Antique Gold Finish', '62 mm'],
          ['Kundan Dome Bridal Jhumka Pair', 'KDB-1303', 'Ivory Gold', 260, 420, 749, 580, 'Brass & Kundan', '22K Look Gold', '65 mm'],
          ['Mini Everyday Gold Bell Jhumkas', 'MEB-1304', 'Yellow Gold', 170, 275, 499, 385, 'Brass Alloy', '18K Gold Plated', '30 mm'],
          ['Peacock Carved Antique Jhumkas', 'PCA-1305', 'Antique Gold', 230, 370, 679, 520, 'Brass', 'Geru Antique Polish', '50 mm'],
          ['Meenakari Enamel Lotus Jhumkas', 'MEL-1306', 'Pink Gold', 225, 360, 649, 499, 'Brass & Enamel', 'Gold Finish', '54 mm'],
        ],
      },
      {
        name: 'Oxidised & Chandbalis',
        slug: 'oxidised-chandbalis',
        prefix: 'OXC',
        pool: 'earrings',
        items: [
          ['Afghani Mirrorwork Oxidised Jhumkas', 'AMO-1401', 'Oxidised Silver', 150, 240, 449, 345, 'German Silver Alloy', 'Oxidised Matte', '60 mm'],
          ['Crescent Pearl Bridal Chandbalis', 'CPC-1402', 'Pearl Gold', 270, 435, 799, 615, 'Brass & Kundan', 'Antique Gold Finish', '68 mm'],
          ['Boho Tribal Ghungroo Chandbalis', 'BTG-1403', 'Silver', 165, 265, 479, 370, 'Brass Alloy', 'Oxidised Silver', '58 mm'],
          ['Emerald Beaded Festive Chandbalis', 'EBC-1404', 'Green Gold', 280, 450, 829, 640, 'Brass & Glass Beads', 'Gold Micron Plated', '65 mm'],
          ['Butterfly Motif Silver Drop Jhumkas', 'BMS-1405', 'Oxidised Black', 145, 235, 429, 330, 'German Silver', 'Black Polish', '48 mm'],
          ['Royal Kundan Bahubali Ear Chains', 'RKB-1406', 'Gold Pearl', 310, 495, 899, 690, 'Brass & Pearl', '22K Look Finish', 'With Sahara'],
        ],
      },
    ],
  },
  {
    name: 'Bangles & Chooda Sets',
    slug: 'bangles-chooda-sets',
    prefix: 'BGL',
    type: 'Women',
    product_type: 'women',
    description: 'Traditional temple bangles, AD party bangles, and bridal bangle stacks.',
    image: IMAGE_POOLS.bracelets[1],
    subcategories: [
      {
        name: 'AD & Gold Plated Bangles',
        slug: 'ad-gold-bangles',
        prefix: 'AGB',
        pool: 'bracelets',
        items: [
          ['Pair of Slim AD Stone Bangles', 'SAB-1501', 'Gold White', 310, 495, 899, 690, 'Brass & AAA AD', '18K Gold Micron', '2.4 / 2.6 / 2.8'],
          ['Set of 4 Filigree Gold Bangles', 'FGB-1502', 'Yellow Gold', 340, 540, 949, 730, 'Brass Alloy', '22K Look Gold', '2.4 / 2.6 / 2.8'],
          ['Ruby & Emerald Kemp Bangle Pair', 'REK-1503', 'Multi Gold', 360, 575, 1049, 810, 'Brass & Kemp', 'Temple Antique Gold', '2.4 / 2.6'],
          ['Rhodium Tennis Cutwork Bangles', 'RTB-1504', 'Silver', 330, 525, 929, 715, 'Copper Alloy & CZ', 'Rhodium Plated', '2.4 / 2.6 / 2.8'],
          ['Pearl Bordered Festive Bangle Set', 'PBB-1505', 'Pearl Gold', 295, 470, 849, 655, 'Brass & Faux Pearl', '18K Gold Finish', 'Set of 4'],
          ['Textured Matte Daily Wear Bangles', 'TMD-1506', 'Antique Gold', 270, 430, 779, 595, 'Brass', 'Micro Gold Polish', 'Set of 4'],
        ],
      },
      {
        name: 'Bridal Stack & Velvet Bangles',
        slug: 'bridal-stack-bangles',
        prefix: 'BSB',
        pool: 'bridal',
        items: [
          ['Red Bridal Kundan Kada Bangle Set', 'RBK-1601', 'Bridal Red', 540, 860, 1549, 1190, 'Brass & Kundan', 'Gold Plated', '24-Piece Set'],
          ['Pastel Pink Velvet & Pearl Stack', 'PVP-1602', 'Blush Pink', 390, 620, 1099, 850, 'Metal & Velvet', 'Antique Gold', '16-Piece Set'],
          ['Maroon Bridal Latkan Bangle Stack', 'MBL-1603', 'Maroon Gold', 580, 920, 1649, 1270, 'Brass & Glass', 'Gold Finish', '28-Piece Set'],
          ['Ivory Pearl Minimal Bridal Chooda', 'IPC-1604', 'Ivory Gold', 620, 990, 1799, 1380, 'Acrylic & Kundan', '22K Look Gold', '22-Piece Set'],
          ['Oxidised Silver Banjara Bangle Set', 'OSB-1605', 'Oxidised Silver', 260, 415, 749, 580, 'German Silver', 'Oxidised Polish', 'Set of 6'],
          ['Royal Emerald Silk Thread Stack', 'RES-1606', 'Emerald Gold', 340, 540, 979, 755, 'Silk Thread & Kundan', 'Gold Embellished', '12-Piece Set'],
        ],
      },
    ],
  },
  {
    name: 'Pearl Jewellery',
    slug: 'pearl-jewellery',
    prefix: 'PRL',
    type: 'Women',
    product_type: 'women',
    description: 'Timeless freshwater-look pearl chokers, drop earrings, rings, and modern accents.',
    image: IMAGE_POOLS.pearls[0],
    subcategories: [
      {
        name: 'Pearl Necklaces & Chokers',
        slug: 'pearl-necklaces-chokers',
        prefix: 'PNC',
        pool: 'pearls',
        items: [
          ['Classic Single Strand Pearl Necklace', 'SSP-1701', 'Ivory White', 260, 420, 749, 580, 'Shell Pearl & Brass', '18K Gold Clasp', '16 in + ext'],
          ['Baroque Pearl Toggle Collar Chain', 'BPT-1702', 'Pearl Gold', 290, 465, 829, 640, 'Stainless Steel & Pearl', 'Anti-Tarnish Gold', '17 in'],
          ['3-Layer Hyderabadi Pearl Mala', 'HPM-1703', 'Cream Gold', 480, 760, 1399, 1080, 'Faux Pearl & Kundan', 'Antique Gold', 'Multi-Layer'],
          ['Minimal Floating Pearl Cord Chain', 'FPC-1704', 'Gold Pearl', 180, 290, 529, 410, '316L Stainless Steel', 'Waterproof Gold', '16 in'],
          ['Pearl & Gold Bead Layered Choker', 'PGB-1705', 'Ivory Gold', 270, 435, 799, 615, 'Brass & Pearl', '18K Gold Micron', '14 in + ext'],
          ['Kundan Brooch Side-Drop Pearl Mala', 'KBP-1706', 'Pearl Emerald', 520, 830, 1499, 1150, 'Brass & Pearl', 'Gold Plated', '20 in'],
        ],
      },
      {
        name: 'Pearl Earrings & Sets',
        slug: 'pearl-earrings-sets',
        prefix: 'PES',
        pool: 'pearls',
        items: [
          ['Timeless Pearl Button Studs', 'PBS-1801', 'Ivory Gold', 130, 210, 399, 310, 'Shell Pearl & Steel', 'Hypoallergenic Post', '10 mm'],
          ['Baroque Pearl Gold Drop Earrings', 'BPD-1802', 'Pearl Gold', 195, 315, 579, 445, 'Brass & Pearl', '18K Gold Plated', '34 mm'],
          ['AD Halo Pearl Bridal Stud Set', 'AHP-1803', 'Silver Pearl', 210, 340, 629, 485, 'Brass & AAA CZ', 'Rhodium Plated', '16 mm'],
          ['Pearl & Gold Necklace Earring Combo', 'PNE-1804', 'Ivory Gold', 390, 620, 1099, 850, 'Brass & Shell Pearl', '18K Gold Plated', '2-Piece Set'],
          ['Delicate Pearl Cluster Ring', 'PCR-1805', 'Gold Pearl', 165, 265, 499, 385, 'Brass & Mini Pearls', 'Anti-Tarnish Gold', 'Adjustable'],
          ['Long Pearl Line Tassel Drops', 'PLD-1806', 'White Gold', 185, 295, 549, 425, 'Brass Alloy & Pearl', '18K Gold Finish', '58 mm'],
        ],
      },
    ],
  },
  {
    name: 'Anklets & Hair Accessories',
    slug: 'anklets-hair-accessories',
    prefix: 'AHA',
    type: 'Women',
    product_type: 'women',
    description: 'Dainty waterproof payals, anti-tarnish anklets, maangtikkas, and bridal hair pins.',
    image: IMAGE_POOLS.bracelets[4],
    subcategories: [
      {
        name: 'Anklets & Payals',
        slug: 'anklets-payals',
        prefix: 'ANK',
        pool: 'bracelets',
        items: [
          ['Double Layer Gold Chain Anklet', 'DGA-1901', '18K Gold', 160, 260, 499, 380, '316L Stainless Steel', 'Waterproof Gold PVD', '9 in + 1.5 in'],
          ['Evil Eye Charm Waterproof Anklet', 'EEA-1902', 'Blue Gold', 150, 240, 449, 345, 'Stainless Steel', 'Anti-Tarnish Gold', '9 in + ext'],
          ['Ghungroo Oxidised Silver Payal Pair', 'GOP-1903', 'Oxidised Silver', 190, 305, 549, 425, 'German Silver Alloy', 'Oxidised Matte', '10 in Pair'],
          ['Bridal Kundan Pearl Payal Pair', 'BKP-1904', 'Gold Pearl', 290, 465, 849, 650, 'Brass & Pearl', '22K Look Finish', '10.5 in Pair'],
          ['Butterfly Dainty Gold Foot Chain', 'BDA-1905', 'Rose Gold', 155, 250, 469, 360, '316L Stainless Steel', 'Rose Gold Finish', '9 in + ext'],
          ['Minimal Heart Bead Summer Anklet', 'HBA-1906', 'Gold', 145, 235, 429, 330, 'Stainless Steel', 'Sweatproof Gold', '9 in + ext'],
        ],
      },
      {
        name: 'Maangtikkas & Hair Pins',
        slug: 'maangtikkas-hair-pins',
        prefix: 'MHP',
        pool: 'bridal',
        items: [
          ['Kundan Crescent Bridal Maangtikka', 'KCM-2001', 'Pearl Gold', 210, 340, 599, 465, 'Brass & Kundan', 'Antique Gold Finish', 'Free Size'],
          ['Oversized Rajasthani Borla Tikka', 'RBT-2002', 'Maroon Gold', 260, 420, 749, 580, 'Brass & Meenakari', '22K Look Gold', 'Traditional'],
          ['Pearl & Crystal Floral Hair Vine', 'PFV-2003', 'Ivory Silver', 220, 355, 649, 495, 'Alloy & Faux Pearl', 'Rhodium Plated', 'Flexible Wire'],
          ['Gold Leaf Minimalist Juda Pin Set', 'GLJ-2004', '18K Gold', 175, 280, 529, 410, 'Brass Alloy', '18K Gold Plated', 'Set of 4'],
          ['AD Stone Elegant Matha Patti', 'AMP-2005', 'Silver White', 420, 670, 1199, 920, 'Brass & AAA CZ', 'Rhodium Plated', 'Bridal Fit'],
          ['Kundan Passa Jhoomar Sidepiece', 'KPJ-2006', 'Green Gold', 340, 540, 979, 755, 'Brass & Pearl', 'Antique Gold Finish', 'With Hook'],
        ],
      },
    ],
  },
];

const SUPPLIER_CODES = ['ZRK01', 'PLM02', 'JAI03', 'SRT04', 'MUM05', 'RAJ06'];

function buildProducts() {
  const products = [];
  let idx = 1;

  for (const cat of CATEGORIES) {
    for (const sub of cat.subcategories) {
      const pool = IMAGE_POOLS[sub.pool] || [cat.image];

      sub.items.forEach((item, i) => {
        const [
          title,
          model,
          variant,
          purchasePrice,
          wholesalePrice,
          retailerPrice,
          resellerPrice,
          baseMaterial,
          plating,
          sizeSpec,
        ] = item;

        const supplierCode = SUPPLIER_CODES[(idx - 1) % SUPPLIER_CODES.length];
        const skuName = `JW-${sub.prefix}-${model}-${String(variant).replace(/\s+/g, '').toUpperCase().slice(0, 6)}`;
        const slug = `${sub.slug}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${idx}`;
        const primaryBase = pool[i % pool.length];
        const secondaryBase = pool[(i + 1) % pool.length];
        const primaryImage = `${primaryBase}&pid=${idx}-1`;
        const secondaryImage = `${secondaryBase}&pid=${idx}-2`;

        products.push({
          sku_name: skuName,
          product_title: title,
          slug,
          category_name: cat.name,
          category_slug: cat.slug,
          sub_category_name: sub.name,
          sub_category_slug: sub.slug,
          product_type: 'women',
          supplier_code: supplierCode,
          model,
          variant,
          purchase_price: purchasePrice,
          wholes_saller_price: wholesalePrice,
          retailer_price: retailerPrice,
          resailer_price: resellerPrice,
          price: retailerPrice,
          qty: 6, // default pieces per box/tray
          initial_stock: 40 + ((idx * 9) % 120),
          short_description: `${title} in ${variant}. Made with ${baseMaterial} & ${plating} — lightweight, skin-friendly, and anti-tarnish.`,
          long_description: `Inspired by modern demi-fine collections, the ${title} (${variant}) combines timeless elegance with everyday durability. Crafted from ${baseMaterial} with a ${plating} finish (${sizeSpec}), this piece is hypoallergenic, nickel-free, and ideal for daily wear, gifting, and festive styling.`,
          description: `${title} - ${baseMaterial}, ${plating} (${sizeSpec})`,
          highlights: [
            `Base Material: ${baseMaterial}`,
            `Finish: ${plating}`,
            'Hypoallergenic, lead & nickel free',
            'Gift-ready anti-tarnish pouch packaging',
          ],
          specifications: [
            { specification_name: 'Base Material', specification_value: baseMaterial },
            { specification_name: 'Plating / Finish', specification_value: plating },
            { specification_name: 'Color / Tone', specification_value: variant },
            { specification_name: 'Size / Length', specification_value: sizeSpec },
            { specification_name: 'Ideal For', specification_value: 'Women' },
            { specification_name: 'Occasion', specification_value: 'Daily Wear, Party, Festive & Gifting' },
            { specification_name: 'Care', specification_value: 'Store in airtight pouch; avoid direct perfume spray' },
          ],
          seo_title: `${title} - ${variant} | Women Imitation Jewellery`,
          seo_description: `Shop ${title} in ${variant}. ${baseMaterial}, ${plating}. Demi-fine & imitation jewellery at wholesale and retail prices.`,
          images: [primaryImage, secondaryImage],
        });

        idx += 1;
      });
    }
  }

  return products;
}

const PRODUCTS = buildProducts();

module.exports = {
  CATEGORY_TYPES,
  CATEGORIES,
  PRODUCTS,
};
