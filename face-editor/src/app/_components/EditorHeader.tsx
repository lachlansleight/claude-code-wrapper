"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { EDITOR_PAGES } from "../_lib/face-editor/editorPages";
import { BridgeStatus } from "./control/BridgeStatus";

/** Every page's header: the name, the page links, and the bridge connection on the right. */
export function EditorHeader(): JSX.Element {
    const pathname = usePathname();

    return (
        <header className="border-b border-face-border text-face-text">
            <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2">
                <Link href="/" className="text-base font-semibold hover:text-face-accent">
                    Sultana
                </Link>
                <nav className="flex gap-1">
                    {EDITOR_PAGES.map(page => {
                        const active = pathname?.startsWith(page.href);
                        return (
                            <Link
                                key={page.href}
                                href={page.href}
                                className={
                                    active
                                        ? "rounded border border-face-accent bg-face-panel-2 px-3 py-1 text-sm text-face-accent"
                                        : "rounded border border-transparent px-3 py-1 text-sm text-face-text hover:bg-face-panel-2"
                                }
                            >
                                {page.label}
                            </Link>
                        );
                    })}
                </nav>
                <div className="ml-auto">
                    <BridgeStatus />
                </div>
            </div>
        </header>
    );
}
