const adyenCheckout = require('../adyenCheckout');
const Logger = require('../../../../../../../../jest/__mocks__/dw/system/Logger');

describe('AdyenCheckout', () => {
    it('should not error when cached gift card amount and actual amount match', () => {
        const args = {
            Order: {
                custom: {},
                setPaymentStatus: jest.fn(),
                setExportStatus: jest.fn(),
                getOrderNo: jest.fn(),
                getOrderToken: jest.fn(),
                getCustomerEmail: jest.fn(),
                paymentInstrument: {
                    custom: {
                        adyenPaymentData: "{}",
                        adyenPartialPaymentsOrder:
                          '{"orderData":"b4c0!BQABAgBzO7ZwfyxJ9ifN0NIgUsuwBdUWb==...",' +
                          '"remainingAmount":{"currency":"EUR","value":20799},' +
                          '"amount":{"currency":"EUR","value":1000}}'

                    },
                    paymentTransaction: {
                        amount: {
                            value: 1000,
                            currencyCode: "EUR"
                        }
                    }
                },
            },
        };

        expect(Logger.error.mock.calls.length).toBe(0);
    })

    it('should throw error when cached gift card amount and actual amount mismatch', () => {
        const args = {
            Order: {
                custom: {},
                setPaymentStatus: jest.fn(),
                setExportStatus: jest.fn(),
                getOrderNo: jest.fn(),
                getOrderToken: jest.fn(),
                getCustomerEmail: jest.fn(),
                paymentInstrument: {
                    custom: {
                        adyenPaymentData: "{}",
                        adyenPartialPaymentsOrder:
                          '{"orderData":"b4c0!BQABAgBzO7ZwfyxJ9ifN0NIgUsuwBdUWb==...",' +
                          '"remainingAmount":{"currency":"EUR","value":20799},' +
                          '"amount":{"currency":"EUR","value":25799}}'

                    },
                    paymentTransaction: {
                        amount: {
                            value: 1000,
                            currencyCode: "EUR"
                        }
                    }
                }
            }
        };
        const testFn = () => {adyenCheckout.createPaymentRequest(args)};
        expect(testFn).toThrow("Cart has been edited after applying a gift card");

    })

    it('should throw error when cached gift card amount and actual amount mismatch', () => {
        const args = {
            Order: {
                custom: {},
                setPaymentStatus: jest.fn(),
                setExportStatus: jest.fn(),
                getOrderNo: jest.fn(),
                getOrderToken: jest.fn(),
                getCustomerEmail: jest.fn(),
                paymentInstrument: {
                    custom: {
                        adyenPaymentData: "{}",
                        adyenPartialPaymentsOrder:
                          '{"orderData":"b4c0!BQABAgBzO7ZwfyxJ9ifN0NIgUsuwBdUWb==...",' +
                          '"remainingAmount":{"currency":"USD","value":20799},' +
                          '"amount":{"currency":"USD","value":1000}}'

                    },
                    paymentTransaction: {
                        amount: {
                            value: 1100,
                            currencyCode: "EUR"
                        }
                    }
                }
            }
        };
        const testFn = () => {adyenCheckout.createPaymentRequest(args)};
        expect(testFn).toThrow("Cart has been edited after applying a gift card");
    })

    describe('remaining amount after gift cards', () => {
        const AdyenHelper = require('*/cartridge/adyen/utils/adyenHelper');

        function createGiftCardArgs(remainingCurrency) {
            const partialPaymentData = JSON.stringify({
                order: { orderData: 'mocked_orderData', pspReference: 'mocked_psp' },
                remainingAmount: { currency: remainingCurrency, value: 700 },
                amount: { currency: 'EUR', value: 1000 },
            });
            session.privacy.partialPaymentData = partialPaymentData;
            return {
                Order: {
                    custom: {},
                    getOrderNo: jest.fn(),
                    getOrderToken: jest.fn(),
                    getCustomerEmail: jest.fn(),
                    paymentInstrument: {
                        custom: {
                            adyenPaymentData: '{"paymentMethod":{"type":"mocked_type"}}',
                            adyenPartialPaymentsOrder: partialPaymentData,
                        },
                        paymentTransaction: {
                            amount: { value: 1000, currencyCode: 'EUR' },
                            custom: {},
                        },
                    },
                },
            };
        }

        beforeEach(() => {
            AdyenHelper.executeCall.mockClear();
        });

        afterEach(() => {
            session.privacy.partialPaymentData = null;
        });

        it('should pay the remaining amount in the order currency', () => {
            adyenCheckout.createPaymentRequest(createGiftCardArgs('EUR'));

            expect(AdyenHelper.executeCall).toHaveBeenCalledWith(
                'AdyenPayment',
                expect.objectContaining({
                    amount: { currency: 'EUR', value: 700 },
                }),
            );
        });

        it('should not pay a remaining amount in another currency', () => {
            const testFn = () =>
                adyenCheckout.createPaymentRequest(createGiftCardArgs('KRW'));

            expect(testFn).toThrow('Cart has been edited after applying a gift card');
            expect(AdyenHelper.executeCall).not.toHaveBeenCalled();
        });
    });
})
