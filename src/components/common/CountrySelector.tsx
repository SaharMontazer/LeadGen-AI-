import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Globe, Search, X } from 'lucide-react';

const COUNTRIES: string[] = [
  'Afghanistan',
  'Albania',
  'Algeria',
  'Andorra',
  'Angola',
  'Antigua and Barbuda',
  'Argentina',
  'Armenia',
  'Australia',
  'Austria',
  'Azerbaijan',
  'Bahamas',
  'Bahrain',
  'Bangladesh',
  'Barbados',
  'Belarus',
  'Belgium',
  'Belize',
  'Benin',
  'Bhutan',
  'Bolivia',
  'Bosnia and Herzegovina',
  'Botswana',
  'Brazil',
  'Brunei',
  'Bulgaria',
  'Burkina Faso',
  'Burundi',
  'Cabo Verde',
  'Cambodia',
  'Cameroon',
  'Canada',
  'Central African Republic',
  'Chad',
  'Chile',
  'China',
  'Colombia',
  'Comoros',
  'Congo',
  'Costa Rica',
  'Croatia',
  'Cuba',
  'Cyprus',
  'Czech Republic',
  'Denmark',
  'Djibouti',
  'Dominica',
  'Dominican Republic',
  'Ecuador',
  'Egypt',
  'El Salvador',
  'Equatorial Guinea',
  'Eritrea',
  'Estonia',
  'Eswatini',
  'Ethiopia',
  'Fiji',
  'Finland',
  'France',
  'Gabon',
  'Gambia',
  'Georgia',
  'Germany',
  'Ghana',
  'Greece',
  'Grenada',
  'Guatemala',
  'Guinea',
  'Guinea-Bissau',
  'Guyana',
  'Haiti',
  'Honduras',
  'Hong Kong',
  'Hungary',
  'Iceland',
  'India',
  'Indonesia',
  'Iran',
  'Iraq',
  'Ireland',
  'Israel',
  'Italy',
  'Jamaica',
  'Japan',
  'Jordan',
  'Kazakhstan',
  'Kenya',
  'Kiribati',
  'Kuwait',
  'Kyrgyzstan',
  'Laos',
  'Latvia',
  'Lebanon',
  'Lesotho',
  'Liberia',
  'Libya',
  'Liechtenstein',
  'Lithuania',
  'Luxembourg',
  'Madagascar',
  'Malawi',
  'Malaysia',
  'Maldives',
  'Mali',
  'Malta',
  'Marshall Islands',
  'Mauritania',
  'Mauritius',
  'Mexico',
  'Micronesia',
  'Moldova',
  'Monaco',
  'Mongolia',
  'Montenegro',
  'Morocco',
  'Mozambique',
  'Myanmar',
  'Namibia',
  'Nauru',
  'Nepal',
  'Netherlands',
  'New Zealand',
  'Nicaragua',
  'Niger',
  'Nigeria',
  'North Korea',
  'North Macedonia',
  'Norway',
  'Oman',
  'Pakistan',
  'Palau',
  'Palestine',
  'Panama',
  'Papua New Guinea',
  'Paraguay',
  'Peru',
  'Philippines',
  'Poland',
  'Portugal',
  'Qatar',
  'Romania',
  'Russia',
  'Rwanda',
  'Saint Kitts and Nevis',
  'Saint Lucia',
  'Saint Vincent and the Grenadines',
  'Samoa',
  'San Marino',
  'Sao Tome and Principe',
  'Saudi Arabia',
  'Senegal',
  'Serbia',
  'Seychelles',
  'Sierra Leone',
  'Singapore',
  'Slovakia',
  'Slovenia',
  'Solomon Islands',
  'Somalia',
  'South Africa',
  'South Korea',
  'South Sudan',
  'Spain',
  'Sri Lanka',
  'Sudan',
  'Suriname',
  'Sweden',
  'Switzerland',
  'Syria',
  'Taiwan',
  'Tajikistan',
  'Tanzania',
  'Thailand',
  'Timor-Leste',
  'Togo',
  'Tonga',
  'Trinidad and Tobago',
  'Tunisia',
  'Turkey',
  'Turkmenistan',
  'Tuvalu',
  'Uganda',
  'Ukraine',
  'United Arab Emirates',
  'United Kingdom',
  'United States',
  'Uruguay',
  'Uzbekistan',
  'Vanuatu',
  'Vatican City',
  'Venezuela',
  'Vietnam',
  'Yemen',
  'Zambia',
  'Zimbabwe',
];

const GLOBAL_OPTION = 'Global';

interface CountrySelectorProps {
  id?: string;
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  maxLength?: number;
}

function parseSelections(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export const CountrySelector: React.FC<CountrySelectorProps> = ({
  id,
  value,
  onChange,
  placeholder = 'Select countries...',
  maxLength = 300,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedList = useMemo(() => parseSelections(value), [value]);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (open) {
      const timer = setTimeout(() => searchInputRef.current?.focus(), 10);
      return () => clearTimeout(timer);
    }
    setQuery('');
  }, [open]);

  const filteredCountries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return COUNTRIES;
    return COUNTRIES.filter((c) => c.toLowerCase().includes(q));
  }, [query]);

  const showGlobalOption =
    !query.trim() || GLOBAL_OPTION.toLowerCase().includes(query.trim().toLowerCase());

  const commitSelections = (nextItems: string[]) => {
    const joined = nextItems.join(', ');
    if (joined.length <= maxLength) {
      onChange(joined);
    }
  };

  const toggleItem = (item: string) => {
    if (item === GLOBAL_OPTION) {
      if (selectedList.includes(GLOBAL_OPTION)) {
        commitSelections(selectedList.filter((v) => v !== GLOBAL_OPTION));
      } else {
        commitSelections([GLOBAL_OPTION]);
        setOpen(false);
      }
      return;
    }

    const withoutGlobal = selectedList.filter((v) => v !== GLOBAL_OPTION);
    const exists = withoutGlobal.some((v) => v.toLowerCase() === item.toLowerCase());
    if (exists) {
      commitSelections(withoutGlobal.filter((v) => v.toLowerCase() !== item.toLowerCase()));
    } else {
      commitSelections([...withoutGlobal, item]);
    }
  };

  const removeItem = (item: string, event: React.MouseEvent) => {
    event.stopPropagation();
    commitSelections(selectedList.filter((v) => v !== item));
  };

  const trimmedQuery = query.trim();
  const hasExactMatch =
    trimmedQuery.toLowerCase() === GLOBAL_OPTION.toLowerCase() ||
    COUNTRIES.some((c) => c.toLowerCase() === trimmedQuery.toLowerCase()) ||
    selectedList.some((s) => s.toLowerCase() === trimmedQuery.toLowerCase());

  return (
    <div ref={containerRef} className="relative">
      <div
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        tabIndex={0}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen((prev) => !prev);
          }
        }}
        className={`w-full min-h-[42px] px-3 py-1.5 text-sm bg-[#161616] border rounded-lg cursor-pointer flex items-center justify-between gap-2 transition-colors ${
          open
            ? 'border-[#9EFF00] ring-2 ring-[#9EFF00]/40'
            : 'border-[#2c2c2c] hover:border-[#3e3e3e]'
        }`}
      >
        <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
          {selectedList.length === 0 ? (
            <span className="text-zinc-500 truncate">{placeholder}</span>
          ) : (
            selectedList.map((item) => (
              <span
                key={item}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-[#9EFF00]/12 text-[#9EFF00] border border-[#9EFF00]/30 rounded-md"
              >
                <span className="truncate max-w-[160px]">{item}</span>
                <button
                  type="button"
                  onClick={(e) => removeItem(item, e)}
                  aria-label={`Remove ${item}`}
                  className="text-[#9EFF00]/80 hover:text-white focus:outline-none"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))
          )}
        </div>
        <ChevronDown
          className={`w-4 h-4 text-zinc-500 shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-[#9EFF00]' : ''
          }`}
        />
      </div>

      {open && (
        <div className="absolute z-40 mt-1.5 w-full bg-[#121212] border border-[#2a2a2a] rounded-xl shadow-2xl overflow-hidden">
          <div className="p-2 border-b border-[#232323] bg-[#0e0e0e]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search country name..."
                className="w-full pl-8 pr-7 py-1.5 text-sm bg-[#181818] text-zinc-100 border border-[#2c2c2c] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#9EFF00]/40 focus:border-[#9EFF00]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div role="listbox" className="max-h-56 overflow-y-auto py-1">
            {showGlobalOption && (
              <button
                type="button"
                onClick={() => toggleItem(GLOBAL_OPTION)}
                className={`w-full px-3 py-2 text-left text-sm flex items-center justify-between gap-2 hover:bg-[#1c1c1c] ${
                  selectedList.includes(GLOBAL_OPTION)
                    ? 'bg-[#9EFF00]/10 text-[#9EFF00] font-medium'
                    : 'text-zinc-300'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Globe className="w-3.5 h-3.5 text-[#9EFF00] shrink-0" />
                  <span>Global (Worldwide)</span>
                </span>
                {selectedList.includes(GLOBAL_OPTION) && (
                  <Check className="w-4 h-4 text-[#9EFF00] shrink-0" />
                )}
              </button>
            )}

            {showGlobalOption && filteredCountries.length > 0 && (
              <div className="my-1 border-t border-[#232323]" />
            )}

            {filteredCountries.map((country) => {
              const isSelected = selectedList.some(
                (item) => item.toLowerCase() === country.toLowerCase()
              );
              return (
                <button
                  key={country}
                  type="button"
                  onClick={() => toggleItem(country)}
                  className={`w-full px-3 py-2 text-left text-sm flex items-center justify-between gap-2 hover:bg-[#1c1c1c] ${
                    isSelected
                      ? 'bg-[#9EFF00]/10 text-[#9EFF00] font-medium'
                      : 'text-zinc-300'
                  }`}
                >
                  <span className="truncate">{country}</span>
                  {isSelected && <Check className="w-4 h-4 text-[#9EFF00] shrink-0" />}
                </button>
              );
            })}

            {filteredCountries.length === 0 && !showGlobalOption && (
              <div className="px-3 py-2.5 text-xs text-zinc-500">
                No matching country found.
              </div>
            )}

            {trimmedQuery.length >= 2 && !hasExactMatch && (
              <button
                type="button"
                onClick={() => {
                  toggleItem(trimmedQuery);
                  setQuery('');
                }}
                className="w-full px-3 py-2 text-left text-xs font-medium text-[#9EFF00] hover:bg-[#9EFF00]/10 border-t border-[#232323]"
              >
                + Use custom location &ldquo;{trimmedQuery}&rdquo;
              </button>
            )}
          </div>

          {selectedList.length > 0 && (
            <div className="px-3 py-2 border-t border-[#232323] bg-[#0e0e0e] flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => commitSelections([])}
                className="text-xs text-zinc-400 hover:text-white"
              >
                Clear all
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="px-2.5 py-1 text-xs font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-md"
              >
                Done
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
