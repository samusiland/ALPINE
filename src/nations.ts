// --------------------------------------------------
// NATIONS
// Countries as ski racing shows them: the three-letter code (as on the
// results boards, e.g. SUI) and the flag. The flag is the emoji built
// from the two-letter country code.
// --------------------------------------------------

// [code, name, two-letter code for the flag]
export const NATIONS: [string, string, string][] = ([
    ['ALB', 'Albania', 'AL'], ['AND', 'Andorra', 'AD'], ['ARG', 'Argentina', 'AR'], ['ARM', 'Armenia', 'AM'],
    ['AUS', 'Australia', 'AU'], ['AUT', 'Austria', 'AT'], ['BEL', 'Belgium', 'BE'], ['BIH', 'Bosnia and Herzegovina', 'BA'],
    ['BRA', 'Brazil', 'BR'], ['BUL', 'Bulgaria', 'BG'], ['CAN', 'Canada', 'CA'], ['CHI', 'Chile', 'CL'],
    ['CHN', 'China', 'CN'], ['CRO', 'Croatia', 'HR'], ['CZE', 'Czechia', 'CZ'], ['DEN', 'Denmark', 'DK'],
    ['ESP', 'Spain', 'ES'], ['EST', 'Estonia', 'EE'], ['FIN', 'Finland', 'FI'], ['FRA', 'France', 'FR'],
    ['GBR', 'Great Britain', 'GB'], ['GEO', 'Georgia', 'GE'], ['GER', 'Germany', 'DE'], ['GRE', 'Greece', 'GR'],
    ['HUN', 'Hungary', 'HU'], ['IND', 'India', 'IN'], ['IRL', 'Ireland', 'IE'], ['ISL', 'Iceland', 'IS'],
    ['ISR', 'Israel', 'IL'], ['ITA', 'Italy', 'IT'], ['JPN', 'Japan', 'JP'], ['KAZ', 'Kazakhstan', 'KZ'],
    ['KOR', 'South Korea', 'KR'], ['LAT', 'Latvia', 'LV'], ['LIE', 'Liechtenstein', 'LI'], ['LTU', 'Lithuania', 'LT'],
    ['LUX', 'Luxembourg', 'LU'], ['MEX', 'Mexico', 'MX'], ['MKD', 'North Macedonia', 'MK'], ['MON', 'Monaco', 'MC'],
    ['MNE', 'Montenegro', 'ME'], ['NED', 'Netherlands', 'NL'], ['NOR', 'Norway', 'NO'], ['NZL', 'New Zealand', 'NZ'],
    ['POL', 'Poland', 'PL'], ['POR', 'Portugal', 'PT'], ['ROU', 'Romania', 'RO'], ['RSA', 'South Africa', 'ZA'],
    ['SRB', 'Serbia', 'RS'], ['SLO', 'Slovenia', 'SI'], ['SVK', 'Slovakia', 'SK'], ['SUI', 'Switzerland', 'CH'],
    ['SWE', 'Sweden', 'SE'], ['TUR', 'Türkiye', 'TR'], ['UKR', 'Ukraine', 'UA'], ['USA', 'United States', 'US']
] as [string, string, string][]).sort((a, b) => a[1].localeCompare(b[1]));

export function nationName(code: string): string {
    return NATIONS.find(n => n[0] === code)?.[1] ?? code;
}

// The flag (an emoji: some computers show it as two letters)
export function flag(code: string): string {
    const two = NATIONS.find(n => n[0] === code)?.[2];
    if (!two) return '';
    return String.fromCodePoint(...[...two].map(c => 0x1f1e6 + c.charCodeAt(0) - 65));
}
