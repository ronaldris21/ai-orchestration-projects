import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";

type Props = {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  ref: React.Ref<HTMLInputElement>;
};

/** The search field of the list on screen, drawn as the other pages draw theirs. */
export function TeamSearch({ label, placeholder, value, onChange, ref }: Props) {
  return (
    <div className="relative min-w-0 basis-full max-md:order-last md:max-w-60 md:flex-1 md:basis-52">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input ref={ref} type="search" aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} className="pl-9" />
    </div>
  );
}
