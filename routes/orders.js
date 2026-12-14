
const express = require("express");
const { ObjectId } = require("mongodb");
const { getDB } = require("../config/db");

const router = express.Router();

// Verify JWT and load logged-in user
async function verifyUser(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader?.startsWith("Bearer ")) {
      return res.status(401).json({
        message: "Authentication required. Please login again.",
      });
    }

    const token = authHeader.split(" ")[1];

    const { jwtVerify, createRemoteJWKSet } = await import("jose");

    const clientURL =
      process.env.CLIENT_URL || "http://localhost:3000";

    const JWKS = createRemoteJWKSet(
      new URL(`${clientURL}/api/auth/jwks`)
    );

    // Verify signature and token expiration.
    // Issuer and audience checks are omitted because
    // the current token issuer does not match CLIENT_URL.
    const { payload } = await jwtVerify(token, JWKS);

    if (!payload.sub) {
      return res.status(401).json({
        message: "Invalid authentication token.",
      });
    }

    const db = getDB();

    const userQuery = [{ id: payload.sub }];

    if (ObjectId.isValid(payload.sub)) {
      userQuery.push({
        _id: new ObjectId(payload.sub),
      });
    }

    const user = await db.collection("user").findOne({
      $or: userQuery,
      isBlocked: { $ne: true },
    });

    if (!user) {
      return res.status(403).json({
        message: "User not found or access denied.",
      });
    }

    req.user = user;
    next();
  } catch (error) {
    console.error("Authentication error:", error.message);

    return res.status(401).json({
      message: "Invalid or expired authentication token.",
    });
  }
}

// Allow specific roles
function allowRoles(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        message: "You do not have permission to perform this action.",
      });
    }

    next();
  };
}

// Admin: Get all orders
router.get("/", verifyUser, allowRoles("admin"), async (req, res) => {
  try {
    const db = getDB();

    const orders = await db.collection("orders")
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    res.json(orders);
  } catch (error) {
    console.error(error);

    res.status(500).json({
      message: "Failed to load orders",
    });
  }
});

// Customer: Get own orders
router.get("/mine", verifyUser, allowRoles("customer"), async (req, res) => {
  try {
    const db = getDB();

    const orders = await db.collection("orders")
      .find({
        customerEmail: req.user.email,
      })
      .sort({ createdAt: -1 })
      .toArray();

    res.json(orders);
  } catch (error) {
    console.error(error);

    res.status(500).json({
      message: "Failed to load your orders",
    });
  }
});

// Vendor: Get own orders
router.get(
  "/vendor/mine",
  verifyUser,
  allowRoles("vendor"),
  async (req, res) => {
    try {
      const db = getDB();

      const orders = await db.collection("orders")
        .find({
          "items.vendorEmail": req.user.email,
        })
        .sort({ createdAt: -1 })
        .toArray();

      res.json(orders);
    } catch (error) {
      console.error(error);

      res.status(500).json({
        message: "Failed to load vendor orders",
      });
    }
  }
);

// Vendor: Get own order statistics
router.get(
  "/vendor/stats",
  verifyUser,
  allowRoles("vendor"),
  async (req, res) => {
    try {
      const db = getDB();

      const result = await db.collection("orders").aggregate([
        {
          $match: {
            "items.vendorEmail": req.user.email,
          },
        },
        {
          $group: {
            _id: "$status",
            count: { $sum: 1 },
          },
        },
      ]).toArray();

      const statusCounts = {
        Pending: 0,
        Accepted: 0,
        Rejected: 0,
        Completed: 0,
        Cancelled: 0,
      };

      result.forEach((item) => {
        if (
          Object.prototype.hasOwnProperty.call(
            statusCounts,
            item._id
          )
        ) {
          statusCounts[item._id] = item.count;
        }
      });

      const totalOrders = Object.values(statusCounts).reduce(
        (total, count) => total + count,
        0
      );

      res.json({
        totalOrders,
        statusCounts,
      });
    } catch (error) {
      console.error("Vendor statistics error:", error);

      res.status(500).json({
        message: "Failed to load vendor statistics",
      });
    }
  }
);

// Get one order: customer owner, related vendor, or admin
router.get("/:id", verifyUser, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        message: "Invalid order ID",
      });
    }

    const db = getDB();

    const order = await db.collection("orders").findOne({
      _id: new ObjectId(req.params.id),
    });

    if (!order) {
      return res.status(404).json({
        message: "Order not found",
      });
    }

    const isOwner =
      order.customerEmail === req.user.email;

    const isAdmin =
      req.user.role === "admin";

    const isVendor =
      req.user.role === "vendor" &&
      order.items?.some(
        (item) => item.vendorEmail === req.user.email
      );

    if (!isOwner && !isAdmin && !isVendor) {
      return res.status(403).json({
        message: "You cannot access this order.",
      });
    }

    res.json(order);
  } catch (error) {
    console.error(error);

    res.status(500).json({
      message: "Failed to load order",
    });
  }
});

// Customer: Create order using verified database prices
router.post("/", verifyUser, allowRoles("customer"), async (req, res) => {
  try {
    const {
      items,
      deliveryAddress,
      deliveryDate,
      message,
    } = req.body;

    if (
      !Array.isArray(items) ||
      items.length === 0 ||
      !deliveryAddress?.trim() ||
      !deliveryDate
    ) {
      return res.status(400).json({
        message: "Please provide all required order information",
      });
    }

    const db = getDB();
    const verifiedItems = [];

    for (const item of items) {
      if (
        !ObjectId.isValid(item.menuItemId) ||
        !Number.isInteger(Number(item.quantity)) ||
        Number(item.quantity) < 1 ||
        Number(item.quantity) > 20
      ) {
        return res.status(400).json({
          message: "Invalid pizza or quantity",
        });
      }

      const menuItem = await db.collection("menuItems").findOne({
        _id: new ObjectId(item.menuItemId),
        status: "Approved",
      });

      if (!menuItem) {
        return res.status(404).json({
          message: "Pizza not found or unavailable",
        });
      }

      if (
        typeof menuItem.price !== "number" ||
        menuItem.price <= 0 ||
        !menuItem.vendorEmail
      ) {
        return res.status(400).json({
          message: "Pizza information is invalid",
        });
      }

      verifiedItems.push({
        menuItemId: menuItem._id.toString(),
        name: menuItem.name,
        price: menuItem.price,
        quantity: Number(item.quantity),
        image: menuItem.image,
        vendorEmail: menuItem.vendorEmail,
      });
    }

    const calculatedTotal = verifiedItems.reduce(
      (total, item) =>
        total + item.price * item.quantity,
      0
    );

    const newOrder = {
      customerEmail: req.user.email,
      items: verifiedItems,
      totalPrice: calculatedTotal,
      deliveryAddress: deliveryAddress.trim(),
      deliveryDate,
      message: typeof message === "string" ? message.trim() : "",
      status: "Pending",
      createdAt: new Date(),
    };

    const result = await db.collection("orders").insertOne(newOrder);

    res.status(201).json({
      message: "Order created successfully",
      orderId: result.insertedId,
    });
  } catch (error) {
    console.error("Create order error:", error);

    res.status(500).json({
      message: "Failed to create order",
    });
  }
});

// Vendor: Accept, Reject or Complete own orders
router.patch(
  "/:id/status",
  verifyUser,
  allowRoles("vendor"),
  async (req, res) => {
    try {
      const { status } = req.body;

      if (!ObjectId.isValid(req.params.id)) {
        return res.status(400).json({
          message: "Invalid order ID",
        });
      }

      if (!["Accepted", "Rejected", "Completed"].includes(status)) {
        return res.status(400).json({
          message: "Invalid order status",
        });
      }

      const db = getDB();

      const allowedPreviousStatus =
        status === "Completed" ? "Accepted" : "Pending";

      const result = await db.collection("orders").updateOne(
        {
          _id: new ObjectId(req.params.id),
          status: allowedPreviousStatus,
          "items.vendorEmail": req.user.email,
        },
        {
          $set: {
            status,
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        return res.status(404).json({
          message:
            "Order not found, or the order status cannot be changed.",
        });
      }

      res.json({
        message: `Order ${status.toLowerCase()} successfully`,
      });
    } catch (error) {
      console.error("Order status update error:", error);

      res.status(500).json({
        message: "Failed to update order",
      });
    }
  }
);

// Customer: Cancel own pending order
router.patch(
  "/:id/cancel",
  verifyUser,
  allowRoles("customer"),
  async (req, res) => {
    try {
      if (!ObjectId.isValid(req.params.id)) {
        return res.status(400).json({
          message: "Invalid order ID",
        });
      }

      const db = getDB();

      const result = await db.collection("orders").updateOne(
        {
          _id: new ObjectId(req.params.id),
          customerEmail: req.user.email,
          status: "Pending",
        },
        {
          $set: {
            status: "Cancelled",
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        return res.status(404).json({
          message: "Your pending order was not found",
        });
      }

      res.json({
        message: "Order cancelled successfully",
      });
    } catch (error) {
      console.error(error);

      res.status(500).json({
        message: "Failed to cancel order",
      });
    }
  }
);

module.exports = router;
