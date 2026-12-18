import { IconSearch } from '../icons';

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
}

export function SearchInput({ value, onChange, placeholder = '搜索', ariaLabel }: SearchInputProps) {
  return (
    <div className="lm-search">
      <span className="lm-search__icon" aria-hidden="true">
        <IconSearch size={14} />
      </span>
      <input
        className="lm-search__input"
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      {value ? (
        <button
          type="button"
          className="lm-search__clear"
          aria-label="清空搜索"
          onClick={() => onChange('')}
        >
          ×
        </button>
      ) : null}
    </div>
  );
}

export default SearchInput;
