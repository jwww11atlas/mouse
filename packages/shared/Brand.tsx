import "./brand.css";
export function Mark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 40 40" width="36" height="36">
      <rect width="40" height="40" rx="11" fill="#267bff" />
      <path fill="white" d="M10 8 33 20 22 22 17 33Z" />
      <path d="M17 33 19 19 33 20 22 22Z" fill="#afd6ff" />
    </svg>
  );
}
export function Brand() {
  return (
    <strong className="brand">
      <Mark />
      Atlas Mouse
    </strong>
  );
}
export function Target() {
  return (
    <div className="target" aria-hidden="true">
      <svg aria-hidden="true" viewBox="0 0 100 100">
        <path d="M18 12 87 48 55 55 40 88Z" fill="currentColor" />
        <path d="M40 88 47 46 87 48 55 55Z" fill="#fff" opacity=".3" />
      </svg>
    </div>
  );
}
