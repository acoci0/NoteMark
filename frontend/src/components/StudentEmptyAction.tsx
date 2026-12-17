import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";

import "./StudentEmptyAction.css";

type Props = { children: string } & (
  | { to: string; onClick?: never }
  | { to?: never; onClick: () => void }
);

export default function StudentEmptyAction({ children, to, onClick }: Props) {
  const className = "nm-action nm-action--accent nm-empty-action";
  const content = <><ArrowRight size={17} aria-hidden="true" /><span>{children}</span></>;

  return to !== undefined
    ? <Link className={className} to={to}>{content}</Link>
    : <button className={className} type="button" onClick={onClick}>{content}</button>;
}
