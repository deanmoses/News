import { createContext } from 'svelte';

/** What a menu lets the items in it do. */
export interface MenuControl {
    close: () => void;
}

/** The menu that an item is in. An item outside any menu throws. */
export const [getMenu, setMenu] = createContext<MenuControl>();
