import React from 'react';
import MarketplacePage from '../components/marketplace/MarketplacePage';

// Properties: homes to buy or rent, offices and shops (lib/marketplace/sides).
// It was a second address for the listing form; links carrying the form's
// parameters still reach it (/list, next.config.js).
export default function PropertiesPage() {
  return <MarketplacePage side="properties" />;
}
