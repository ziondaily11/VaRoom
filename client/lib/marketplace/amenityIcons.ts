import { AMENITY_ICON, HOTEL_AMENITY_ICON, ICON_AIRPLANE, ICON_GENERIC_AMENITY, VENUE_AMENITY_ICON } from '../booking/bookingIcons';
import { OFFICE_SHOP_AMENITY_ICONS } from '../listWizard/officeShopIcons';

// The Marketplace filter's amenities drawn with the line icons the listing
// page and the listing wizard already use. Three hotel ones have none there.
const HOTEL_EXTRAS: Record<string, string> = {
  hotel_restaurant_bar: VENUE_AMENITY_ICON.venue_bar,
  hotel_airport_shuttle: ICON_AIRPLANE,
  hotel_room_service: VENUE_AMENITY_ICON.venue_in_house_catering,
};

/** An amenity's icon (SVG markup), whichever category it came from. */
export const amenityIcon = (key: string): string =>
  HOTEL_AMENITY_ICON[key] || HOTEL_EXTRAS[key] || AMENITY_ICON[key] || OFFICE_SHOP_AMENITY_ICONS[key] || ICON_GENERIC_AMENITY;
