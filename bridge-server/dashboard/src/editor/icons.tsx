// The few pictures the editor's buttons need, drawn here so the site carries
// no icon library. Each is 1em square and takes the text colour.

function Icon(props: { children: React.ReactNode }): JSX.Element {
    return (
        <svg viewBox="0 0 16 16" width="1em" height="1em" fill="currentColor" aria-hidden="true">
            {props.children}
        </svg>
    );
}

export function FaPlay(): JSX.Element {
    return (
        <Icon>
            <path d="M4 2.5v11l9-5.5z" />
        </Icon>
    );
}

export function FaPause(): JSX.Element {
    return (
        <Icon>
            <path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" />
        </Icon>
    );
}

export function FaFastBackward(): JSX.Element {
    return (
        <Icon>
            <path d="M2 2.5h2v11H2zM14 2.5v11L5 8z" />
        </Icon>
    );
}

export function FaVolumeUp(): JSX.Element {
    return (
        <Icon>
            <path d="M2 6h2.5L8 3v10L4.5 10H2z" />
            <path
                d="M10 5.5a3.5 3.5 0 0 1 0 5M11.7 3.6a6 6 0 0 1 0 8.8"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinecap="round"
            />
        </Icon>
    );
}

export function FaVolumeMute(): JSX.Element {
    return (
        <Icon>
            <path d="M2 6h2.5L8 3v10L4.5 10H2z" />
            <path d="M10.5 6l3.5 4M14 6l-3.5 4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </Icon>
    );
}

export function FaTimes(): JSX.Element {
    return (
        <Icon>
            <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </Icon>
    );
}
