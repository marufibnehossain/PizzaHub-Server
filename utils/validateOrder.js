import { ObjectId } from "mongodb";

export const validateOrder = (body) => {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        return {
            isValid: false,
            message: "Invalid order information.",
        };
    }

    const { menuItemId, deliveryDate, deliveryAddress, message = "", expectedPrice } = body;

    if (typeof menuItemId !== "string" || !ObjectId.isValid(menuItemId)) {
        return {
            isValid: false,
            message: "Invalid menu item ID.",
        };
    }

    if (typeof expectedPrice !== "number" || !Number.isFinite(expectedPrice) || expectedPrice <= 0) {
        return {
            isValid: false,
            message: "Invalid expected product price.",
        };
    }

    if (typeof deliveryDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)) {
        return {
            isValid: false,
            message: "Please provide a valid delivery date.",
        };
    }

    const parsedDate = new Date(`${deliveryDate}T00:00:00.000Z`);

    if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== deliveryDate) {
        return {
            isValid: false,
            message: "Invalid delivery date.",
        };
    }

    const bangladeshTime = new Date(Date.now() + 6 * 60 * 60 * 1000);

    const today = bangladeshTime.toISOString().slice(0, 10);

    if (deliveryDate < today) {
        return {
            isValid: false,
            message: "Delivery date cannot be in the past.",
        };
    }

    if (typeof deliveryAddress !== "string" || deliveryAddress.trim().length < 5 || deliveryAddress.trim().length > 500) {
        return {
            isValid: false,
            message:"Delivery address must be between 5 and 500 characters.",
        };
    }

    if (typeof message !== "string" || message.trim().length > 500) {
        return {
            isValid: false,
            message:"Message cannot exceed 500 characters.",
        };
    }

    return {
        isValid: true,
        data: {
            menuItemId,
            deliveryDate,
            deliveryAddress: deliveryAddress.trim(),
            message: message.trim(),
            expectedPrice,
        },
    };
};