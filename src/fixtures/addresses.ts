export interface CorpusAddress {
  address: string;
  city: string;
  zone: string;
}

export const ADDRESS_CORPUS: readonly CorpusAddress[] = [
  { address: "Stanford Hotel, 118 Soy Street, Mong Kok, Kowloon, Hong Kong", city: "Hong Kong", zone: "Asia/Hong_Kong" },
  { address: "Cordis Hong Kong, 555 Shanghai Street, Mong Kok, Kowloon, Hong Kong", city: "Hong Kong", zone: "Asia/Hong_Kong" },
  { address: "Eaton HK, 380 Nathan Road, Yau Ma Tei, Kowloon, Hong Kong", city: "Hong Kong", zone: "Asia/Hong_Kong" },
  { address: "380 Nathan Road, Yau Ma Tei, Hong Kong SAR", city: "Hong Kong", zone: "Asia/Hong_Kong" },
  { address: "The Langham, 8 Peking Road, Tsim Sha Tsui, Kowloon, Hong Kong", city: "Hong Kong", zone: "Asia/Hong_Kong" },
  { address: "Mandarin Oriental, 5 Connaught Road Central, Central, Hong Kong", city: "Hong Kong", zone: "Asia/Hong_Kong" },
  { address: "Jantzen Tailor, 25-27 Des Voeux Road Central, Central, Hong Kong", city: "Hong Kong", zone: "Asia/Hong_Kong" },
  { address: "Grand Hyatt, 1 Harbour Road, Wan Chai, Hong Kong", city: "Hong Kong", zone: "Asia/Hong_Kong" },
  { address: "Lee Tung Avenue, 200 Queen's Road East, Wan Chai, Hong Kong", city: "Hong Kong", zone: "Asia/Hong_Kong" },
  { address: "Hotel Lisboa, 2-4 Avenida de Lisboa, Macau", city: "Macau", zone: "Asia/Macau" },
  { address: "Hotel Lisboa, 2-4 Avenida de Lisboa, Macao", city: "Macau", zone: "Asia/Macau" },
  { address: "Galaxy Macau, Estrada da Baía de Nossa Senhora da Esperança, Cotai, Macau", city: "Macau", zone: "Asia/Macau" },
  { address: "The Fullerton, 1 Fullerton Square, Singapore 049178", city: "Singapore", zone: "Asia/Singapore" },
  { address: "Marina Bay Sands, 10 Bayfront Avenue, Singapore", city: "Singapore", zone: "Asia/Singapore" },
  { address: "No.1001 Baoan South Road, Luohu District, Shenzhen, China 518001", city: "Shenzhen", zone: "Asia/Shanghai" },
  { address: "Futian, Shenzhen, Guangdong, China", city: "Shenzhen", zone: "Asia/Shanghai" },
  { address: "Luohu District, Shenzhen", city: "Shenzhen", zone: "Asia/Shanghai" },
  { address: "Hotel Resol Ueno, 7-2-9 Ueno, Taito-ku, Tokyo 110-0005, Japan", city: "Tokyo", zone: "Asia/Tokyo" },
  { address: "1-19-1 Kabukicho, Shinjuku-ku, Tokyo", city: "Tokyo", zone: "Asia/Tokyo" },
  { address: "1-1-1 Shibuya, Shibuya-ku, Tokyo", city: "Tokyo", zone: "Asia/Tokyo" },
  { address: "4-5-47 Minami-Azabu, Minato-ku, Tokyo 106-0047, Japan", city: "Tokyo", zone: "Asia/Tokyo" },
  { address: "2-1-1 Nihonbashi, Chuo-ku, Tokyo, Japan", city: "Tokyo", zone: "Asia/Tokyo" },
  { address: "1-1 Marunouchi, Chiyoda-ku, Tokyo", city: "Tokyo", zone: "Asia/Tokyo" },
];

export const PARTIAL_ADDRESSES: readonly CorpusAddress[] = [
  { address: "7-2-9 Ueno, Taito-ku, Japan", city: "Tokyo", zone: "Asia/Tokyo" },
  { address: "118 Soy Street, Mong Kok, Kowloon", city: "Hong Kong", zone: "Asia/Hong_Kong" },
  { address: "380 Nathan Road, Yau Ma Tei", city: "Hong Kong", zone: "Asia/Hong_Kong" },
];

export const UNREADABLE_ADDRESS = "12 Nowhere Lane";

export function addressesIn(city: string): CorpusAddress[] {
  return ADDRESS_CORPUS.filter((a) => a.city === city);
}
