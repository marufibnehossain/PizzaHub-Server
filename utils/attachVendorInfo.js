import { ObjectId } from "mongodb";

export const attachVendorInfo = async (menuItems, userCollection) => {
    if (menuItems.length === 0) {
        return [];
    }

    const vendorIds = [
        ...new Set(
            menuItems.map((item) => item.vendorId)
        ),
    ];

    const userIds = vendorIds.map((id) =>
        ObjectId.isValid(id)
            ? new ObjectId(id)
            : id
    );

    const vendors = await userCollection
        .find(
            {
                _id: {
                    $in: userIds,
                },
            },
            {
                projection: {
                    name: 1,
                    email: 1,
                    businessName: 1,
                    role: 1,
                    isBlocked: 1,
                },
            }
        )
        .toArray();

    const itemsWithVendor = menuItems.map((item) => {
        const vendor = vendors.find((user) =>
            String(user._id) === item.vendorId
        );

        return {
            ...item,
            vendor: vendor
                ? {
                    id: String(vendor._id),
                    name: vendor.name,
                    email: vendor.email,
                    businessName:
                        vendor.businessName || null,
                    role: vendor.role,
                    isBlocked: vendor.isBlocked === true,
                }
                : null,
        };
    });

    return itemsWithVendor;
};