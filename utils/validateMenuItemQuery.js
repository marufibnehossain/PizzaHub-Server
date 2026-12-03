import { MENU_CATEGORIES, MENU_SORT_OPTIONS } from "../constants/menu.js";

export const validateMenuItemQuery = (query) => {
    const {search = "", category = "all", location = "", sort = MENU_SORT_OPTIONS.NEWEST} = query;

    if (typeof search !== "string" || search.trim().length > 100) {
        return {
            isValid: false,
            message: "Invalid search value.",
        };
    }

    if (typeof category !== "string" || (category !== "all" && !MENU_CATEGORIES.includes(category))) {
        return {
            isValid: false,
            message: "Invalid menu category.",
        };
    }

    if (typeof location !== "string" || location.trim().length > 100) {
        return {
            isValid: false,
            message: "Invalid location value.",
        };
    }

    if (typeof sort !== "string" || !Object.values(MENU_SORT_OPTIONS).includes(sort)) {
        return {
            isValid: false,
            message: "Invalid sorting option.",
        };
    }

    return {
        isValid: true,
        data: {
            search: search.trim(),
            category,
            location: location.trim(),
            sort,
        },
    };
};