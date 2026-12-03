package com.example.invoice.export_service.service;

import com.example.invoice.common.enums.InvoiceEventType;
import com.example.invoice.common.enums.PaymentStatus;
import com.example.invoice.common.kafka.dto.InvoiceEventDTO;
import com.example.invoice.common.kafka.dto.InvoiceItemDTO;
import com.example.invoice.export_service.IntegrationTest;
import com.example.invoice.export_service.entity.PdfDocument;
import com.example.invoice.export_service.repository.ExportInvoiceItemRepository;
import com.example.invoice.export_service.repository.ExportInvoiceRepository;
import com.example.invoice.export_service.repository.PdfDocumentRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

class InvoiceEventHandlerServiceIT extends IntegrationTest {

    @Autowired
    InvoiceEventHandlerService handler;
    @Autowired
    ExportInvoiceRepository invoiceRepository;
    @Autowired
    ExportInvoiceItemRepository itemRepository;
    @Autowired
    PdfDocumentRepository pdfRepository;

    @BeforeEach
    void clean() {
        pdfRepository.deleteAll();
        itemRepository.deleteAll();
        invoiceRepository.deleteAll();
    }

    @Test
    @DisplayName("a delete event removes the invoice, its items and its PDF, and nothing else")
    void deleteRemovesTheProjection() {
        handler.processInvoiceEvent(created(501L), UUID.randomUUID().toString());
        handler.processInvoiceEvent(created(502L), UUID.randomUUID().toString());
        pdfRepository.save(PdfDocument.builder()
                .requestId(UUID.randomUUID()).invoiceId(501L)
                .content(new byte[] { 1 }).createdAt(LocalDateTime.now())
                .build());

        handler.processInvoiceEvent(deleted(501L), UUID.randomUUID().toString());

        assertThat(invoiceRepository.existsById(501L)).isFalse();
        assertThat(invoiceRepository.existsById(502L)).isTrue();
        assertThat(itemRepository.count()).isEqualTo(1);
        assertThat(pdfRepository.count()).isZero();
    }

    @Test
    @DisplayName("deleting an invoice that was never projected is not an error")
    void deleteOfUnknownInvoiceIsIgnored() {
        assertThatCode(() -> handler.processInvoiceEvent(deleted(999L), UUID.randomUUID().toString()))
                .doesNotThrowAnyException();
    }

    private InvoiceEventDTO created(Long invoiceId) {
        return InvoiceEventDTO.builder()
                .invoiceId(invoiceId).customerId(1L)
                .name("Test Co").email("test@example.com")
                .invoiceDate(LocalDate.of(2026, 9, 5))
                .totalAmount(new BigDecimal("20.00"))
                .paymentStatus(PaymentStatus.PENDING)
                .archived(false)
                .createdAt(LocalDateTime.now())
                .contentHash("hash-" + invoiceId)
                .eventType(InvoiceEventType.CREATED)
                .items(List.of(InvoiceItemDTO.builder()
                        .description("Widget").quantity(2)
                        .unitPrice(new BigDecimal("10.00"))
                        .totalPrice(new BigDecimal("20.00"))
                        .build()))
                .build();
    }

    private InvoiceEventDTO deleted(Long invoiceId) {
        return InvoiceEventDTO.builder()
                .invoiceId(invoiceId).customerId(1L)
                .eventType(InvoiceEventType.DELETE_INVOICE)
                .build();
    }
}
