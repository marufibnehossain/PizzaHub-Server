import express from "express";
import { MongoClient, ObjectId } from "mongodb";
import "dotenv/config";
import cors from "cors";
import { verifyToken } from "./middlewares/verifyToken.js";
import { verifyRole } from "./middlewares/verifyRole.js";
import { MENU_STATUS, MENU_AVAILABILITY_ACTIONS, MENU_REVIEW_ACTIONS, MENU_SORT_OPTIONS } from "./constants/menu.js";
import { validateMenuItem } from "./utils/validateMenuItem.js";
import { SUBSCRIPTION_PLANS, FREE_MENU_ITEM_LIMIT, PREMIUM_SUBSCRIPTION } from "./constants/subscription.js";
import { getEffectiveSubscription } from "./utils/getEffectiveSubscription.js";
import { attachVendorInfo } from "./utils/attachVendorInfo.js";
import { validateMenuItemQuery } from "./utils/validateMenuItemQuery.js";
import { escapeRegex } from "./utils/escapeRegex.js";
import { preparePublicMenuItems } from "./utils/preparePublicMenuItems.js";
import { ORDER_STATUS, ORDER_REVIEW_ACTIONS } from "./constants/order.js";
import { validateOrder } from "./utils/validateOrder.js";
import { stripe } from "./utils/stripe.js";
import { stripeWebhook } from "./handlers/stripeWebhook.js";
import { validateProfile } from "./utils/validateProfile.js";

const app = express();

const client = new MongoClient(process.env.MONGODB_URI);

app.use(
  cors({
      origin: process.env.CLIENT_URL,
      credentials: true
  })
);
// app.use(express.json());

export async function connectToMongoDB() {
  await client.connect();
  console.log("You successfully connected to MongoDB!");
  return client;
}

const mongoClient = await connectToMongoDB();

const db = mongoClient.db("pizzahub");

const userCollection = db.collection("user");

const menuItemsCollection = db.collection("menuItems");

const ordersCollection = db.collection("orders");

const transactionsCollection = db.collection("transactions");

await transactionsCollection.createIndex({ stripeSessionId: 1 }, { unique: true });

app.post("/webhooks/stripe", express.raw({ type: "application/json" }), stripeWebhook(mongoClient, userCollection, transactionsCollection));

app.use(express.json());

const verifyAdmin = verifyRole(userCollection, "admin");

const verifyVendor = verifyRole(userCollection, "vendor");

const verifyCustomer = verifyRole(userCollection, "customer");

app.get("/test-admin", verifyToken, verifyAdmin, (req, res) => {
  res.status(200).json({
    success: true,
    message: "Admin access granted.",
    role: req.userRole,
  });
});

app.get("/test-vendor", verifyToken, verifyVendor, (req, res) => {
  res.status(200).json({
    success: true,
    message: "Vendor access granted.",
    role: req.userRole,
  });
});

app.get("/test-customer", verifyToken, verifyCustomer, (req, res) => {
  res.status(200).json({
    success: true,
    message: "Customer access granted.",
    role: req.userRole,
  });
});

app.get("/menu-items/featured", async (req, res) => {
    try {
        const menuItems = await menuItemsCollection.find({ status: MENU_STATUS.APPROVED }).sort({ createdAt: -1, _id: -1 }).toArray();
        const publicItems = await preparePublicMenuItems(menuItems, userCollection, menuItemsCollection);
        const premiumItems = publicItems.filter((item) => item.vendor.subscriptionPlan === SUBSCRIPTION_PLANS.PREMIUM);
        const freeItems = publicItems.filter((item) => item.vendor.subscriptionPlan === SUBSCRIPTION_PLANS.FREE);
        const featuredItems = [...premiumItems, ...freeItems].slice(0, 8);
        return res.status(200).json({ success: true, message: "Featured menu items retrieved successfully.", data: featuredItems });
    } catch (error) {
        console.error("Featured menu retrieval error:", error);
        return res.status(500).json({ success: false, message: "Failed to retrieve featured menu items." });
    }
});

app.post("/menu-items", verifyToken, verifyVendor, async (req, res) => {
  try {
    const validation = validateMenuItem(req.body);

    if (!validation.isValid) {
        return res.status(400).json({
          success: false,
          message: validation.message,
        });
    }

    const vendorId = req.user.sub;

    const vendor = await userCollection.findOne({
      _id: ObjectId.isValid(vendorId) ? new ObjectId(vendorId) : vendorId,
    });

    if (!vendor || vendor.role !== "vendor" || vendor.isBlocked === true) {
      return res.status(403).json({
        success: false,
        message: "Vendor access denied.",
      });
    }

    const effectivePlan = getEffectiveSubscription(vendor);

    if (effectivePlan === SUBSCRIPTION_PLANS.FREE) {

      const itemCount = await menuItemsCollection.countDocuments({
        vendorId: vendorId,
        status: {
          $in: [
              MENU_STATUS.PENDING,
              MENU_STATUS.APPROVED,
          ],
        },
      });
      
        if (itemCount >= FREE_MENU_ITEM_LIMIT) {
          return res.status(403).json({
            success: false,
            message: "Free plan limit reached. Upgrade to Premium to add more menu items.",
          });
        }
    }

    const menuItem = {
      ...validation.data,
      vendorId: vendorId,
      status: MENU_STATUS.PENDING,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
      
    const result = await menuItemsCollection.insertOne(menuItem);

    return res.status(201).json({
      success: true,
      message: "Menu item submitted for approval.",
      data: {
          ...menuItem,
          _id: result.insertedId,
      },
    });

  } catch (error) {
        console.error("Create menu item error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to create menu item.",
      });
    }
  }
);

app.get("/menu-items/my-items", verifyToken, verifyVendor, async (req, res) => {
  try {
    const vendorId = req.user.sub;

    const query = {
      vendorId: vendorId,
    };

    const menuItems = await menuItemsCollection.find(query).sort({ createdAt: -1 }).toArray();

    return res.status(200).json({
      success: true,
      message: "Menu items retrieved successfully.",
      data: menuItems,
    });

  } catch (error) {
    console.error("Get vendor menu items error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve menu items.",
      data: [],
    });
  }
});

app.get("/menu-items/:id/vendor", verifyToken, verifyVendor, async (req, res) => {
  try {
    const id = req.params.id;
    const vendorId = req.user.sub;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid menu item ID.",
      });
    }

    const query = {
      _id: new ObjectId(id),
      vendorId: vendorId,
    };

    const menuItem = await menuItemsCollection.findOne(query);

    if (!menuItem) {
      return res.status(404).json({
        success: false,
        message: "Menu item not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Menu item retrieved successfully.",
      data: menuItem,
    });

  } catch (error) {
    console.error("Get single menu item error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve menu item.",
    });
  }
});

app.patch("/menu-items/:id", verifyToken, verifyVendor, async (req, res) => {
  try {
    const id = req.params.id;
    const vendorId = req.user.sub;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid menu item ID.",
      });
    }

    const query = {
      _id: new ObjectId(id),
      vendorId: vendorId,
    };

    const existingItem = await menuItemsCollection.findOne(query);

    if (!existingItem) {
      return res.status(404).json({
        success: false,
        message: "Menu item not found.",
      });
    }

    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      return res.status(400).json({
        success: false,
        message: "Invalid request body.",
      });
    }

    const allowedFields = [
      "itemName",
      "category",
      "description",
      "price",
      "location",
      "images",
    ];

    const submittedFields = Object.keys(req.body);

    if (submittedFields.length === 0 || submittedFields.some((field) => !allowedFields.includes(field))) {
      return res.status(400).json({
        success: false,
        message: "Please provide valid fields to update.",
      });
    }

    const updatedData = {
      ...existingItem,
      ...req.body,
    };

    const validation = validateMenuItem(updatedData);

    if (!validation.isValid) {
      return res.status(400).json({
        success: false,
        message: validation.message,
      });
    }

    const needsNewSlot = existingItem.status !== MENU_STATUS.PENDING && existingItem.status !== MENU_STATUS.APPROVED;

    if (needsNewSlot) {
      const vendor = await userCollection.findOne({
        _id: ObjectId.isValid(vendorId) ? new ObjectId(vendorId) : vendorId,
      });

      if (!vendor || vendor.role !== "vendor" || vendor.isBlocked === true) {
        return res.status(403).json({
          success: false,
          message: "Vendor access denied.",
        });
      }

      const effectivePlan = getEffectiveSubscription(vendor);

      if (effectivePlan === SUBSCRIPTION_PLANS.FREE) {
        const itemCount = await menuItemsCollection.countDocuments({
          vendorId: vendorId,
          status: {
            $in: [
                MENU_STATUS.PENDING,
                MENU_STATUS.APPROVED,
            ],
          },
        });

        if (itemCount >= FREE_MENU_ITEM_LIMIT) {
          return res.status(403).json({
            success: false,
            message: "Free plan limit reached. Free up a slot or upgrade to Premium.",
          });
        }
      }
    }

    const updatedFields = {
      ...validation.data,
      status: MENU_STATUS.PENDING,
      updatedAt: new Date(),
    };

    const result = await menuItemsCollection.updateOne(
      {
        ...query,
        status: existingItem.status,
        updatedAt: existingItem.updatedAt,
      },
      {
        $set: updatedFields,
      }
    );

    if (result.matchedCount === 0) {
      return res.status(409).json({
        success: false,
        message: "Menu item changed. Please refresh and try again.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Menu item updated and submitted for approval.",
      data: {
        ...existingItem,
        ...updatedFields,
      },
    });

  } catch (error) {
    console.error("Update menu item error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to update menu item.",
    });
  }
});

app.patch("/menu-items/:id/availability", verifyToken, verifyVendor, async (req, res) => {
  try {
    const id = req.params.id;
    const vendorId = req.user.sub;
    const action = req.body?.action;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid menu item ID.",
      });
    }

    if (action !== MENU_AVAILABILITY_ACTIONS.DEACTIVATE && action !== MENU_AVAILABILITY_ACTIONS.RESUBMIT) {
      return res.status(400).json({
        success: false,
        message: "Invalid availability action.",
      });
    }

    const query = {
      _id: new ObjectId(id),
      vendorId: vendorId,
    };

    const menuItem = await menuItemsCollection.findOne(query);

    if (!menuItem) {
      return res.status(404).json({
        success: false,
        message: "Menu item not found.",
      });
    }

    let newStatus;
    let message;

    if (action === MENU_AVAILABILITY_ACTIONS.DEACTIVATE) {
      if (menuItem.status !== MENU_STATUS.APPROVED && menuItem.status !== MENU_STATUS.PENDING) {
        return res.status(400).json({
          success: false,
          message: "This menu item cannot be deactivated.",
        });
      }

      newStatus = MENU_STATUS.INACTIVE;
      message = "Menu item deactivated successfully.";
    }

    if (action === MENU_AVAILABILITY_ACTIONS.RESUBMIT) {
      if (menuItem.status !== MENU_STATUS.INACTIVE) {
        return res.status(400).json({
          success: false,
          message: "Only inactive items can be resubmitted directly.",
        });
      }

      const validation = validateMenuItem(menuItem);

      if (!validation.isValid) {
        return res.status(400).json({
          success: false,
          message: validation.message,
        });
      }

      const vendor = await userCollection.findOne({
        _id: ObjectId.isValid(vendorId) ? new ObjectId(vendorId) : vendorId,
      });

      if (!vendor || vendor.role !== "vendor" || vendor.isBlocked === true) {
        return res.status(403).json({
          success: false,
          message: "Vendor access denied.",
        });
      }

      const plan = getEffectiveSubscription(vendor);

      if (plan === SUBSCRIPTION_PLANS.FREE) {
        const usedSlots = await menuItemsCollection.countDocuments({
          vendorId: vendorId,
          status: {
            $in: [
              MENU_STATUS.PENDING,
              MENU_STATUS.APPROVED,
            ],
          },
        });

        if (usedSlots >= FREE_MENU_ITEM_LIMIT) {
          return res.status(403).json({
            success: false,
            message: "Free plan limit reached. Free up a slot or upgrade to Premium.",
          });
        }
      }

      newStatus = MENU_STATUS.PENDING;
      message = "Menu item submitted for approval.";
    }

    const updatedFields = {
        status: newStatus,
        updatedAt: new Date(),
    };

    const result = await menuItemsCollection.updateOne(
      {
          ...query,
          status: menuItem.status,
          updatedAt: menuItem.updatedAt,
      },
      {
          $set: updatedFields,
      }
    );

    if (result.matchedCount === 0) {
      return res.status(409).json({
        success: false,
        message: "Menu item changed. Please refresh and try again.",
      });
    }

    return res.status(200).json({
        success: true,
        message: message,
        data: {
            ...menuItem,
            ...updatedFields,
        },
    });

  } catch (error) {
    console.error(
      "Update menu availability error:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Failed to update menu availability.",
    });
  }
});

app.delete("/menu-items/:id", verifyToken, verifyVendor, async (req, res) => {
  try {
    const id = req.params.id;
    const vendorId = req.user.sub;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid menu item ID.",
      });
    }

    const query = {
      _id: new ObjectId(id),
      vendorId: vendorId,
    };

    const result = await menuItemsCollection.deleteOne(query);

    if (result.deletedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "Menu item not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Menu item deleted successfully.",
    });

  } catch (error) {
      console.error("Delete menu item error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to delete menu item.",
    });
  }
});

app.get("/vendors/me/subscription", verifyToken, verifyVendor, async (req, res) => {
  try {
    const vendorId = req.user.sub;

    const vendor = await userCollection.findOne({
      _id: ObjectId.isValid(vendorId)
        ? new ObjectId(vendorId)
        : vendorId,
    });

    if (!vendor || vendor.role !== "vendor" || vendor.isBlocked === true) {
      return res.status(403).json({
        success: false,
        message: "Vendor access denied.",
      });
    }

    const plan = getEffectiveSubscription(vendor);

    const usedSlots = await menuItemsCollection.countDocuments({
      vendorId: vendorId,
      status: {
        $in: [
          MENU_STATUS.PENDING,
          MENU_STATUS.APPROVED,
        ],
      },
    });

    const isPremium = plan === SUBSCRIPTION_PLANS.PREMIUM;

    const maxItems = isPremium ? null : FREE_MENU_ITEM_LIMIT;

    const remainingSlots = isPremium ? null : Math.max(0, FREE_MENU_ITEM_LIMIT - usedSlots);

    return res.status(200).json({
      success: true,
      message: "Subscription retrieved successfully.",
      data: {
        plan,
        usedSlots,
        maxItems,
        remainingSlots,
        expiresAt: isPremium ? vendor.subscriptionExpiresAt : null,
        premiumOffer: {
          priceCents: PREMIUM_SUBSCRIPTION.PRICE_CENTS,
          currency: PREMIUM_SUBSCRIPTION.CURRENCY,
          durationDays: PREMIUM_SUBSCRIPTION.DURATION_DAYS,
        },
      },
    });
  } catch (error) {
      console.error("Get vendor subscription error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve subscription.",
      });
  }
});

const verifyProfileUser = verifyRole(userCollection, "customer", "vendor", "admin");

app.get("/users/me/profile", verifyToken, verifyProfileUser, async (req, res) => {
    try {
        const userId = req.user.sub;
        const user = await userCollection.findOne(
            { _id: ObjectId.isValid(userId) ? new ObjectId(userId) : userId },
            { projection: { name: 1, email: 1, image: 1, role: 1, businessName: 1, subscriptionPlan: 1, subscriptionExpiresAt: 1, createdAt: 1 } }
        );
        if (!user) {
            return res.status(404).json({ success: false, message: "User profile not found." });
        }
        const plan = user.role === "vendor" ? getEffectiveSubscription(user) : null;
        const profile = {
            _id: String(user._id),
            name: user.name,
            email: user.email,
            image: user.image || null,
            role: user.role,
            businessName: user.role === "vendor" ? user.businessName || "" : null,
            subscriptionPlan: plan,
            subscriptionExpiresAt: plan === SUBSCRIPTION_PLANS.PREMIUM ? user.subscriptionExpiresAt : null,
            createdAt: user.createdAt,
        };
        return res.status(200).json({ success: true, message: "Profile retrieved successfully.", data: profile });
    } catch (error) {
        console.error("Profile retrieval error:", error);
        return res.status(500).json({ success: false, message: "Failed to retrieve profile." });
    }
});

app.patch("/users/me/profile", verifyToken, verifyProfileUser, async (req, res) => {
    try {
        const userId = req.user.sub;
        const userFilter = { _id: ObjectId.isValid(userId) ? new ObjectId(userId) : userId };
        const user = await userCollection.findOne(userFilter, { projection: { role: 1, isBlocked: 1 } });
        if (!user || user.isBlocked === true) {
            return res.status(403).json({ success: false, message: "Your account is unavailable." });
        }
        const validationError = validateProfile(req.body, user.role);
        if (validationError) {
            return res.status(400).json({ success: false, message: validationError });
        }
        const updates = { name: req.body.name.trim(), updatedAt: new Date() };
        if (req.body.image !== undefined) {
            updates.image = req.body.image;
        }
        if (user.role === "vendor" && req.body.businessName !== undefined) {
            updates.businessName = req.body.businessName.trim();
        }
        const result = await userCollection.updateOne(
            { ...userFilter, role: user.role, isBlocked: { $ne: true } },
            { $set: updates }
        );
        if (result.matchedCount !== 1) {
            return res.status(409).json({ success: false, message: "Your account has changed. Please refresh and try again." });
        }
        return res.status(200).json({ success: true, message: "Profile updated successfully." });
    } catch (error) {
        console.error("Profile update error:", error);
        return res.status(500).json({ success: false, message: "Failed to update profile." });
    }
});

app.get("/admin/dashboard/stats", verifyToken, verifyAdmin, async (req, res) => {
    try {
        const [users, menuItems, orders, transactions] = await Promise.all([
            userCollection.find({}, { projection: { role: 1, isBlocked: 1 } }).toArray(),
            menuItemsCollection.find({}, { projection: { status: 1 } }).toArray(),
            ordersCollection.find({}, { projection: { status: 1 } }).toArray(),
            transactionsCollection.find({ status: "paid", plan: SUBSCRIPTION_PLANS.PREMIUM, currency: "usd" }, { projection: { amount: 1 } }).toArray(),
        ]);
        const statistics = {
            users: {
                total: users.length,
                customers: users.filter((user) => user.role === "customer").length,
                vendors: users.filter((user) => user.role === "vendor").length,
                admins: users.filter((user) => user.role === "admin").length,
                blocked: users.filter((user) => user.isBlocked === true).length,
            },
            menuItems: {
                total: menuItems.length,
                pending: menuItems.filter((item) => item.status === MENU_STATUS.PENDING).length,
                approved: menuItems.filter((item) => item.status === MENU_STATUS.APPROVED).length,
                rejected: menuItems.filter((item) => item.status === MENU_STATUS.REJECTED).length,
                inactive: menuItems.filter((item) => item.status === MENU_STATUS.INACTIVE).length,
            },
            orders: {
                total: orders.length,
                pending: orders.filter((order) => order.status === ORDER_STATUS.PENDING).length,
                accepted: orders.filter((order) => order.status === ORDER_STATUS.ACCEPTED).length,
                rejected: orders.filter((order) => order.status === ORDER_STATUS.REJECTED).length,
                cancelled: orders.filter((order) => order.status === ORDER_STATUS.CANCELLED).length,
            },
            payments: {
                totalTransactions: transactions.length,
                totalRevenue: transactions.reduce((total, transaction) => total + transaction.amount, 0),
                currency: "usd",
            },
        };
        return res.status(200).json({ success: true, message: "Dashboard statistics retrieved successfully.", data: statistics });
    } catch (error) {
        console.error("Admin dashboard statistics error:", error);
        return res.status(500).json({ success: false, message: "Failed to retrieve dashboard statistics." });
    }
});

app.get("/admin/transactions", verifyToken, verifyAdmin, async (req, res) => {
    try {
        const transactions = await transactionsCollection.find(
            { status: "paid", plan: SUBSCRIPTION_PLANS.PREMIUM, currency: "usd" },
            { projection: { vendorId: 1, vendorName: 1, vendorEmail: 1, stripeSessionId: 1, paymentIntentId: 1, plan: 1, amount: 1, currency: 1, status: 1, durationDays: 1, subscriptionStartsAt: 1, subscriptionExpiresAt: 1, createdAt: 1 } }
        ).sort({ createdAt: -1, _id: -1 }).toArray();
        return res.status(200).json({ success: true, message: "Transactions retrieved successfully.", data: transactions });
    } catch (error) {
        console.error("Admin transaction retrieval error:", error);
        return res.status(500).json({ success: false, message: "Failed to retrieve transactions." });
    }
});

app.get("/admin/users", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const users = await userCollection.find({}, {
      projection: {
        name: 1,
        email: 1,
        image: 1,
        role: 1,
        isBlocked: 1,
        businessName: 1,
        subscriptionPlan: 1,
        subscriptionExpiresAt: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    }).sort({ createdAt: -1, _id: -1 }).toArray();
    const adminUsers = users.map((user) => ({
      ...user,
      isBlocked: user.isBlocked === true,
      subscriptionPlan: user.role === "vendor" ? getEffectiveSubscription(user) : null,
      subscriptionExpiresAt: user.role === "vendor" && getEffectiveSubscription(user) === SUBSCRIPTION_PLANS.PREMIUM ? user.subscriptionExpiresAt : null,
    }));
    return res.status(200).json({ success: true, message: "Users retrieved successfully.", data: adminUsers });
  } catch (error) {
    console.error("Admin user retrieval error:", error);
    return res.status(500).json({ success: false, message: "Failed to retrieve users." });
  }
});

app.patch("/admin/users/:id/role", verifyToken, verifyAdmin, async (req, res) => {
    try {
        const id = req.params.id;
        const { role } = req.body || {};
        if (!ObjectId.isValid(id)) {
            return res.status(400).json({ success: false, message: "Invalid user ID." });
        }
        if (role !== "customer" && role !== "vendor") {
            return res.status(400).json({ success: false, message: "Invalid role. Only Customer and Vendor roles are permitted." });
        }
        if (id === req.user.sub) {
            return res.status(403).json({ success: false, message: "You cannot change your own role." });
        }
        const user = await userCollection.findOne({ _id: new ObjectId(id) });
        if (!user) {
            return res.status(404).json({ success: false, message: "User not found." });
        }
        if (user.role !== "customer" && user.role !== "vendor") {
            return res.status(403).json({ success: false, message: "This account's role cannot be modified." });
        }
        if (user.role === role) {
            return res.status(200).json({ success: true, message: "The user already has this role.", data: { _id: user._id, role: user.role } });
        }
        if (user.role === "customer") {
            const existingOrder = await ordersCollection.findOne({ customerId: String(user._id) }, { projection: { _id: 1 } });
            if (existingOrder) {
                return res.status(409).json({ success: false, message: "This Customer has existing orders and cannot change roles." });
            }
        }
        if (user.role === "vendor") {
            if (getEffectiveSubscription(user) === SUBSCRIPTION_PLANS.PREMIUM) {
                return res.status(409).json({ success: false, message: "This Vendor has an active Premium subscription." });
            }
            const existingMenuItem = await menuItemsCollection.findOne({ vendorId: String(user._id) }, { projection: { _id: 1 } });
            const existingOrder = await ordersCollection.findOne({ vendorId: String(user._id) }, { projection: { _id: 1 } });
            const existingTransaction = await transactionsCollection.findOne({ vendorId: String(user._id) }, { projection: { _id: 1 } });
            if (existingMenuItem || existingOrder || existingTransaction) {
                return res.status(409).json({ success: false, message: "This Vendor has existing business records and cannot change roles." });
            }
        }
        const now = new Date();
        const update = role === "vendor"
            ? { $set: { role, subscriptionPlan: SUBSCRIPTION_PLANS.FREE, updatedAt: now }, $unset: { subscriptionExpiresAt: "" } }
            : { $set: { role, updatedAt: now }, $unset: { subscriptionPlan: "", subscriptionExpiresAt: "", businessName: "" } };
        const result = await userCollection.updateOne({ _id: user._id, role: user.role }, update);
        if (result.matchedCount !== 1) {
            return res.status(409).json({ success: false, message: "The user's role has changed. Please refresh and try again." });
        }
        return res.status(200).json({ success: true, message: "User role updated successfully.", data: { _id: user._id, role } });
    } catch (error) {
        console.error("Admin user role update error:", error);
        return res.status(500).json({ success: false, message: "Failed to update user role." });
    }
});

app.post("/subscriptions/checkout", verifyToken, verifyVendor, async (req, res) => {
    try {
        const vendorId = req.user.sub;
        const vendor = await userCollection.findOne({
            _id: ObjectId.isValid(vendorId) ? new ObjectId(vendorId) : vendorId,
            role: "vendor",
            isBlocked: { $ne: true },
        });

        if (!vendor) {
            return res.status(403).json({
                success: false,
                message: "Vendor account is unavailable.",
            });
        }

        if (getEffectiveSubscription(vendor) === SUBSCRIPTION_PLANS.PREMIUM) {
            return res.status(409).json({
                success: false,
                message: "You already have an active Premium subscription.",
            });
        }

        const { PRICE_CENTS, CURRENCY, DURATION_DAYS } = PREMIUM_SUBSCRIPTION;

        if (!Number.isSafeInteger(PRICE_CENTS) || PRICE_CENTS < 50 || !Number.isSafeInteger(DURATION_DAYS) || DURATION_DAYS <= 0 || DURATION_DAYS > 365) {
          return res.status(500).json({
            success: false,
            message: "Premium subscription configuration is invalid.",
          });
        }

        const clientUrl = process.env.CLIENT_URL.replace(/\/+$/, "");

        const session = await stripe.checkout.sessions.create({
            mode: "payment",
            allowed_payment_method_types: ["card"],
            adaptive_pricing: { enabled: false },
            customer_email: vendor.email,
            client_reference_id: vendorId,
            line_items: [
                {
                    price_data: {
                        currency: CURRENCY,
                        product_data: {
                            name: "PizzaHub Premium",
                            description: `${DURATION_DAYS} days of Premium vendor access`,
                        },
                        unit_amount: PRICE_CENTS,
                    },
                    quantity: 1,
                },
            ],
            metadata: {
                application: "pizzahub",
                vendorId,
                plan: SUBSCRIPTION_PLANS.PREMIUM,
                durationDays: String(DURATION_DAYS),
                expectedAmount: String(PRICE_CENTS),
                currency: CURRENCY,
            },
            success_url: `${clientUrl}/dashboard/vendor/subscription?payment=success&session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${clientUrl}/dashboard/vendor/subscription?payment=cancelled`,
        });

        if (!session.url) {
            return res.status(502).json({
                success: false,
                message: "Unable to retrieve the Stripe checkout URL.",
            });
        }

        return res.status(201).json({
            success: true,
            message: "Checkout session created successfully.",
            data: {
                sessionId: session.id,
                checkoutUrl: session.url,
            },
        });
    } catch (error) {
        console.error("Subscription checkout error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Failed to create the checkout session.",
        });
    }
});

app.get("/subscriptions/payment-status", verifyToken, verifyVendor, async (req, res) => {
    try {
        const vendorId = req.user.sub;
        const sessionId = req.query.sessionId;
        if (typeof sessionId !== "string" || !sessionId.startsWith("cs_test_") || sessionId.length > 255) {
            return res.status(400).json({ success: false, message: "Invalid checkout session ID." });
        }
        const transaction = await transactionsCollection.findOne({ vendorId, stripeSessionId: sessionId, plan: SUBSCRIPTION_PLANS.PREMIUM, status: "paid" }, { projection: { stripeSessionId: 1, amount: 1, currency: 1, durationDays: 1, subscriptionExpiresAt: 1 } });
        if (!transaction) {
            return res.status(200).json({ success: true, message: "Payment fulfillment has not been confirmed.", data: { status: "pending", transaction: null } });
        }
        return res.status(200).json({ success: true, message: "Payment verified successfully.", data: { status: "confirmed", transaction } });
    } catch (error) {
        console.error("Subscription payment status error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to verify payment status." });
    }
});

app.get("/admin/menu-items", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const menuItems =
      await menuItemsCollection
        .find({})
        .sort({ createdAt: -1 })
        .toArray();

    const itemsWithVendor =
      await attachVendorInfo(
        menuItems,
        userCollection
      );

    return res.status(200).json({
      success: true,
      message: "Menu items retrieved successfully.",
      data: itemsWithVendor,
    });

  } catch (error) {
      console.error(
        "Admin menu retrieval error:",
        error
      );

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve menu items.",
        data: [],
    });
  }
});

app.get("/admin/menu-items/:id", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const id = req.params.id;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid menu item ID.",
      });
    }

    const menuItem = await menuItemsCollection.findOne({
      _id: new ObjectId(id),
    });

    if (!menuItem) {
      return res.status(404).json({
        success: false,
        message: "Menu item not found.",
      });
    }

    const [itemWithVendor] = await attachVendorInfo(
      [menuItem],
      userCollection
    );

    return res.status(200).json({
      success: true,
      message: "Menu item retrieved successfully.",
      data: itemWithVendor,
    });

  } catch (error) {
      console.error("Admin single menu retrieval error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve menu item.",
      });
  }
});

app.patch("/admin/menu-items/:id/status", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const id = req.params.id;

    const { action, expectedUpdatedAt } = req.body || {};

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid menu item ID.",
      });
    }

    if (action !== MENU_REVIEW_ACTIONS.APPROVE && action !== MENU_REVIEW_ACTIONS.REJECT) {
      return res.status(400).json({
        success: false,
        message: "Invalid review action.",
      });
    }

    if (typeof expectedUpdatedAt !== "string") {
      return res.status(400).json({
        success: false,
        message: "Product review timestamp is required.",
      });
    }

    const reviewedDate = new Date(expectedUpdatedAt);

    if (!Number.isFinite(reviewedDate.getTime())) {
      return res.status(400).json({
        success: false,
        message: "Invalid product review timestamp.",
      });
    }

    const query = {_id: new ObjectId(id)};

    const menuItem = await menuItemsCollection.findOne(query);

    if (!menuItem) {
      return res.status(404).json({
        success: false,
        message: "Menu item not found.",
      });
    }

    if (menuItem.status !== MENU_STATUS.PENDING) {
      return res.status(409).json({
        success: false,
        message: "Only pending menu items can be reviewed.",
      });
    }

    if (new Date(menuItem.updatedAt).getTime() !== reviewedDate.getTime()) {
      return res.status(409).json({
        success: false,
        message: "This menu item has changed. Refresh the product before reviewing it.",
      });
    }

    if (action === MENU_REVIEW_ACTIONS.APPROVE) {
      const validation = validateMenuItem(menuItem);

      if (!validation.isValid) {
        return res.status(400).json({
          success: false,
          message: validation.message,
        });
      }

      const vendorId = menuItem.vendorId;

      const vendor = await userCollection.findOne({
        _id: ObjectId.isValid(vendorId)
            ? new ObjectId(vendorId)
            : vendorId,
      });

      if (!vendor || vendor.role !== "vendor" || vendor.isBlocked === true) {
        return res.status(403).json({
          success: false,
          message: "Cannot approve a product belonging to an unavailable or blocked vendor.",
        });
      }
    }

    const newStatus =
      action === MENU_REVIEW_ACTIONS.APPROVE
          ? MENU_STATUS.APPROVED
          : MENU_STATUS.REJECTED;

    const updatedFields = {
      status: newStatus,
      updatedAt: new Date(),
    };

    const result = await menuItemsCollection.updateOne(
      {
        ...query,
        status: MENU_STATUS.PENDING,
        updatedAt: reviewedDate,
      },
      {
        $set: updatedFields,
      }
    );

    if (result.matchedCount === 0) {
      return res.status(409).json({
        success: false,
        message: "Menu item changed. Refresh and try again.",
      });
    }

    const [updatedItem] =
      await attachVendorInfo(
        [
            {
                ...menuItem,
                ...updatedFields,
            },
        ],
        userCollection
      );

    return res.status(200).json({
      success: true,
      message:
        action === MENU_REVIEW_ACTIONS.APPROVE
            ? "Menu item approved successfully."
            : "Menu item rejected successfully.",
      data: updatedItem,
    });

  } catch (error) {
    console.error("Admin menu review error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to review menu item.",
    });
  }
});

app.get("/menu-items", async (req, res) => {
  try {
    const validation = validateMenuItemQuery(req.query);

    if (!validation.isValid) {
      return res.status(400).json({
        success: false,
        message: validation.message,
        data: [],
      });
    }

    const { search, category, location, sort} = validation.data;

    const query = {status: MENU_STATUS.APPROVED};

    if (search) {
      query.itemName = {
        $regex: escapeRegex(search),
        $options: "i",
      };
    }

    if (category !== "all") {
        query.category = category;
    }

    if (location) {
      query.location = {
        $regex: escapeRegex(location),
        $options: "i",
      };
    }

    let sortOptions = {
      createdAt: -1,
      _id: -1,
    };

    if (sort === MENU_SORT_OPTIONS.PRICE_ASC) {
      sortOptions = {
        price: 1,
        _id: 1,
      };
    }

    if (sort === MENU_SORT_OPTIONS.PRICE_DESC) {
      sortOptions = {
        price: -1,
        _id: 1,
      };
    }

    const menuItems = await menuItemsCollection.find(query).sort(sortOptions).toArray();

    const publicItems = await preparePublicMenuItems(
      menuItems,
      userCollection,
      menuItemsCollection
    );

    return res.status(200).json({
      success: true,
      message: "Public menu items retrieved successfully.",
      data: publicItems,
    });

  } catch (error) {
      console.error("Public menu retrieval error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve menu items.",
        data: [],
      });
  }
});

app.get("/menu-items/:id", async (req, res) => {
  try {
    const id = req.params.id;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid menu item ID.",
      });
    }

      const menuItem = await menuItemsCollection.findOne({
        _id: new ObjectId(id),
        status: MENU_STATUS.APPROVED,
      });

      if (!menuItem) {
        return res.status(404).json({
          success: false,
          message: "Menu item not found.",
        });
      }

      const [publicItem] = await preparePublicMenuItems(
        [menuItem],
        userCollection,
        menuItemsCollection
      );

      if (!publicItem) {
        return res.status(404).json({
          success: false,
          message: "Menu item not found.",
        });
      }

      return res.status(200).json({
        success: true,
        message: "Menu item retrieved successfully.",
        data: publicItem,
      });

  } catch (error) {
    console.error("Public menu item retrieval error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve menu item.",
    });
  }
});

app.post("/orders", verifyToken, verifyCustomer, async (req, res) => {
  try {
    const validation = validateOrder(req.body);

    if (!validation.isValid) {
      return res.status(400).json({
        success: false,
        message: validation.message,
      });
    }

    const { menuItemId, deliveryDate, deliveryAddress, message, expectedPrice } = validation.data;

    const customerId = req.user.sub;

    const customer = await userCollection.findOne(
      {
        _id: ObjectId.isValid(customerId)
          ? new ObjectId(customerId)
          : customerId,

        role: "customer",

        isBlocked: {
          $ne: true,
        },
      },
      {
        projection: {
          name: 1,
          email: 1,
        },
      }
    );

    if (!customer) {
      return res.status(403).json({
        success: false,
        message: "Customer account is unavailable.",
      });
    }

    const menuItem =
      await menuItemsCollection.findOne({
        _id: new ObjectId(menuItemId),
        status: MENU_STATUS.APPROVED,
      });

    if (!menuItem) {
      return res.status(404).json({
        success: false,
        message: "This menu item is unavailable.",
      });
    }

    const availableItems = await preparePublicMenuItems([menuItem], userCollection, menuItemsCollection);
    
    if (availableItems.length === 0) {
        return res.status(404).json({ success: false, message: "This product is no longer available for ordering." });
    }

    if (typeof menuItem.price !== "number" || !Number.isFinite(menuItem.price) || menuItem.price <= 0) {
      return res.status(409).json({
        success: false,
        message: "This menu item cannot currently be ordered.",
      });
    }

    if (menuItem.price !== expectedPrice) {
      return res.status(409).json({
          success: false,
          message: "The product price has changed. Please review the latest price before ordering.",
      });
    }

    const vendor = await userCollection.findOne(
      {
        _id: ObjectId.isValid(menuItem.vendorId)
          ? new ObjectId(menuItem.vendorId)
          : menuItem.vendorId,

        role: "vendor",

        isBlocked: {
          $ne: true,
        },
      },
      {
        projection: {
          name: 1,
          businessName: 1,
        },
      }
    );

    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: "This menu item is unavailable.",
      });
    }

    const now = new Date();

    const order = {
      customerId,

      vendorId: String(vendor._id),

      menuItemId: String(menuItem._id),

      product: {
        itemName: menuItem.itemName,
        category: menuItem.category,
        price: menuItem.price,
        image: menuItem.images?.[0] || null,
      },

      customer: {
        name: customer.name,
        email: customer.email,
      },

      vendor: {
        displayName:
          vendor.businessName?.trim() ||
          vendor.name,
      },

      deliveryDate,
      deliveryAddress,
      message,
      status: ORDER_STATUS.PENDING,
      createdAt: now,
      updatedAt: now,
    };

    const result = await ordersCollection.insertOne(order);

    return res.status(201).json({
      success: true,
      message: "Order placed successfully.",
      data: {
        ...order,
        _id: result.insertedId,
      },
    });

  } catch (error) {
    console.error("Order creation error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to place order.",
    });
  }
});

app.get("/orders/my-orders", verifyToken, verifyCustomer, async (req, res) => {
    try {
        const customerId = req.user.sub;
        const orders = await ordersCollection
            .find({ customerId })
            .sort({ createdAt: -1, _id: -1 })
            .toArray();

        return res.status(200).json({
            success: true,
            message: "Customer orders retrieved successfully.",
            data: orders,
        });
    } catch (error) {
        console.error("Customer order retrieval error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to retrieve your orders.",
            data: [],
        });
    }
});

app.patch("/orders/:id/cancel", verifyToken, verifyCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const customerId = req.user.sub;

        if (!ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid order ID.",
            });
        }

        const orderFilter = {
            _id: new ObjectId(id),
            customerId,
        };

        const order = await ordersCollection.findOne(orderFilter);

        if (!order) {
            return res.status(404).json({
                success: false,
                message: "Order not found.",
            });
        }

        if (order.status !== ORDER_STATUS.PENDING) {
            return res.status(409).json({
                success: false,
                message: "Only pending orders can be cancelled.",
            });
        }

        const updatedAt = new Date();

        const result = await ordersCollection.updateOne(
            { ...orderFilter, status: ORDER_STATUS.PENDING },
            { $set: { status: ORDER_STATUS.CANCELLED, updatedAt } }
        );

        if (result.matchedCount === 0) {
            return res.status(409).json({
                success: false,
                message: "The order has changed. Please refresh your orders and try again.",
            });
        }

        return res.status(200).json({
            success: true,
            message: "Order cancelled successfully.",
            data: {
                ...order,
                status: ORDER_STATUS.CANCELLED,
                updatedAt,
            },
        });
    } catch (error) {
        console.error("Order cancellation error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to cancel the order.",
        });
    }
});

app.get("/orders/vendor-orders", verifyToken, verifyVendor, async (req, res) => {
  try {
    const vendorId = req.user.sub;
    const orders = await ordersCollection.find({ vendorId }).sort({ createdAt: -1, _id: -1 }).toArray();

    return res.status(200).json({
      success: true,
      message: "Vendor orders retrieved successfully.",
      data: orders,
    });
  } catch (error) {
    console.error("Vendor order retrieval error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve received orders.",
      data: [],
    });
  }
});

app.patch("/orders/:id/review", verifyToken, verifyVendor, async (req, res) => {
    try {
        const { id } = req.params;
        const { action } = req.body || {};
        const vendorId = req.user.sub;

        if (!ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid order ID.",
            });
        }

        if (!Object.values(ORDER_REVIEW_ACTIONS).includes(action)) {
            return res.status(400).json({
                success: false,
                message: "Invalid order review action.",
            });
        }

        const orderFilter = {
            _id: new ObjectId(id),
            vendorId,
        };

        const order = await ordersCollection.findOne(orderFilter);

        if (!order) {
            return res.status(404).json({
                success: false,
                message: "Order not found.",
            });
        }

        if (order.status !== ORDER_STATUS.PENDING) {
            return res.status(409).json({
                success: false,
                message: "Only pending orders can be accepted or rejected.",
            });
        }

        const status = action === ORDER_REVIEW_ACTIONS.ACCEPT ? ORDER_STATUS.ACCEPTED : ORDER_STATUS.REJECTED;
        const updatedAt = new Date();

        const result = await ordersCollection.updateOne(
            { ...orderFilter, status: ORDER_STATUS.PENDING },
            { $set: { status, updatedAt } }
        );

        if (result.matchedCount === 0) {
            return res.status(409).json({
                success: false,
                message: "The order has changed. Please refresh your orders and try again.",
            });
        }

        return res.status(200).json({
            success: true,
            message: `Order ${status} successfully.`,
            data: {
                ...order,
                status,
                updatedAt,
            },
        });
    } catch (error) {
        console.error("Vendor order review error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to update the order.",
        });
    }
});

app.get("/", (req, res) => {
  res.send("PizzaHub Server is running!");
});

app.get("/test-protected", verifyToken, (req, res) => {
  res.status(200).json({
    success: true,
    message: "JWT verification successful!",
    userId: req.user.sub,
  });
});

const port = process.env.PORT || 5000;

app.listen(port, () => {
  console.log(`Server is running on port ${port}`);
});