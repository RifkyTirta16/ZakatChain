import { useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { ReactNode } from 'react';

export interface InputProps {
  type?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  children?: ReactNode;
  value?: string;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  id?: string;
  label?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  min?: number | string;
  step?: number | string;
  name?: string;
  autoComplete?: string;
}

export const Input = ({
  type = 'text',
  placeholder,
  disabled,
  className = '',
  value,
  onChange,
  id,
  label,
  hint,
  error,
  required,
  min,
  step,
  name,
  autoComplete,
}: InputProps) => {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const isPassword = type === 'password';
  const [visible, setVisible] = useState(false);

  // Detect form resets without retaining a copy of the previous password.
  const hasPassword = isPassword && Boolean(value);
  const [hadPassword, setHadPassword] = useState(hasPassword);
  if (hadPassword !== hasPassword) {
    setHadPassword(hasPassword);
    if (!hasPassword) setVisible(false);
  }

  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={inputId} className="block text-xs font-semibold uppercase tracking-wider text-slateText">
          {label}
          {required && <span className="text-danger ml-0.5">*</span>}
        </label>
      )}
      <div className="relative">
        <input
          type={isPassword && visible ? 'text' : type}
          id={inputId}
          name={name}
          autoComplete={autoComplete}
          placeholder={placeholder}
          disabled={disabled}
          required={required}
          min={min}
          step={step}
          aria-invalid={Boolean(error)}
          className={`
            w-full min-h-[44px] rounded-[10px] border bg-white py-2.5 pl-3.5 text-sm text-forest-dark
            ${isPassword ? 'pr-12' : 'pr-3.5'}
            placeholder:text-slate-400 outline-none transition-colors
            focus-visible:ring-2 focus-visible:ring-primary/25 focus-visible:border-primary
            disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed
            ${error ? 'border-danger focus-visible:ring-danger/25 focus-visible:border-danger' : 'border-slate-300'}
            ${className}
          `}
          value={value ?? ''}
          onChange={onChange}
        />
        {isPassword && (
          <button
            type="button"
            aria-label={visible ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
            aria-controls={inputId}
            disabled={disabled}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-lg text-slate-500 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
            onMouseDown={event => event.preventDefault()}
            onClick={() => setVisible(current => !current)}
          >
            {visible ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
          </button>
        )}
      </div>
      {hint && !error && <p className="text-xs text-slate-500">{hint}</p>}
      {error && <p className="text-xs font-medium text-danger">{error}</p>}
    </div>
  );
};
