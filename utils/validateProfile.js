export const validateProfile = (body, role) => {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        return "Invalid profile information.";
    }
    const allowedFields = role === "vendor" ? ["name", "image", "businessName"] : ["name", "image"];
    if (Object.keys(body).some((key) => !allowedFields.includes(key))) {
        return "The request contains fields that cannot be updated.";
    }
    if (typeof body.name !== "string" || body.name.trim().length < 2 || body.name.trim().length > 80) {
        return "Name must contain between 2 and 80 characters.";
    }
    if (body.image !== undefined && body.image !== null) {
        if (typeof body.image !== "string" || body.image.length > 2048) {
            return "Invalid profile image.";
        }
        try {
            const imageUrl = new URL(body.image);
            if (imageUrl.protocol !== "https:" || imageUrl.hostname !== "i.ibb.co" || imageUrl.username || imageUrl.password || imageUrl.port) {
                return "Please upload a valid profile image.";
            }
        } catch {
            return "Invalid profile image URL.";
        }
    }
    if (body.businessName !== undefined && (typeof body.businessName !== "string" || body.businessName.trim().length > 100)) {
        return "Business name must not exceed 100 characters.";
    }
    return null;
};